/**
 * app.ts — monta o app Express (api-contract §3 ordem de execução).
 *
 * 1. requestIdMiddleware (X-Request-Id)   → correlação com audit_log
 * 2. helmet()                             → headers de segurança
 * 3. cors({ origin: FRONTEND_ORIGIN })    → CORS restrito, nunca '*'
 * 4. express.json({ limit: '100kb' })     → arquivos vão ao S3; JSON é só metadado
 * 5. rateLimit global por IP (in-memory dev; Redis em prod F4)
 * 6. clerkMiddleware({ publishableKey })  → valida JWT; injeta auth
 * 7. rotas (requireRole → resolveContext → handler)
 * 8. notFoundHandler + errorHandler
 *
 * `index.ts` importa `app` e faz o listen (mantendo /api/health aqui).
 */

import path from 'node:path'
import type { IncomingMessage } from 'node:http'
import { fileURLToPath } from 'node:url'
import { config as loadEnv } from 'dotenv'
import express from 'express'
import { clerkMiddleware } from '@clerk/express'
import cors from 'cors'
import helmet from 'helmet'

import { requestIdMiddleware, errorHandler, notFoundHandler } from './lib/errors'
import { rateLimit } from './lib/rateLimit'
import { mountRoutes } from './routes'
import { devStorageRouter } from './routes/dev-storage'
import { startSealExpiryScheduler, stopSealExpiryScheduler } from './lib/seal-expiry-scheduler'
import { startEvidenceQueue, stopEvidenceQueue } from './jobs/evidenceQueue'

// Carrega o .env.local da raiz do monorepo (o CLI do Clerk grava as chaves lá).
const __dirname = path.dirname(fileURLToPath(import.meta.url))
loadEnv({ path: path.resolve(__dirname, '../../.env.local') })

// Em desenvolvimento, o frontend usa `VITE_CLERK_PUBLISHABLE_KEY`. Se uma
// variável `CLERK_PUBLISHABLE_KEY` vazia/inválida existir no ambiente, ela não
// pode esconder a chave válida carregada do `.env.local`.
const clerkPublishableKey = [process.env.CLERK_PUBLISHABLE_KEY, process.env.VITE_CLERK_PUBLISHABLE_KEY]
  .find((value) => typeof value === 'string' && /^pk_(test|live)_/.test(value))

export const app = express()

app.disable('x-powered-by')
app.use(requestIdMiddleware)

// Observabilidade leve (perf): loga só as requisições que passam de 800ms, no finish.
// Não loga o caminho feliz para não poluir; o formato é grep-friendly por path.
const SLOW_REQUEST_MS = 800
app.use((req, res, next) => {
  const startedAt = Date.now()
  res.on('finish', () => {
    const durationMs = Date.now() - startedAt
    if (durationMs > SLOW_REQUEST_MS) {
      const path = (req.originalUrl ?? req.url ?? '').split('?')[0]
      console.warn(`[slow] ${req.method} ${path} ${res.statusCode} ${durationMs}ms`)
    }
  })
  next()
})

app.use(helmet())

const frontendOrigins = new Set(
  (
    process.env.FRONTEND_ORIGIN ??
    'http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174'
  )
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
)

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || frontendOrigins.has(origin)) {
        callback(null, true)
        return
      }

      callback(null, false)
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
  }),
)
// JSON padrão, mas para o webhook do Clerk preservamos o body BRUTO em `req.rawBody`
// (o HMAC Svix assina os bytes originais, não o JSON re-emitido — S04).
// `verify` recebe IncomingMessage (sem originalUrl); `req.url` no ponto do body-parser
// já é o path completo (`/api/webhooks/clerk`).
app.use(
  express.json({
    limit: '100kb',
    verify: (req, _res, buf) => {
      if (req.url?.startsWith('/api/webhooks/clerk')) {
        ;(req as IncomingMessage & { rawBody?: Buffer }).rawBody = buf
      }
    },
  }),
)

// Rate limit global por IP (in-memory dev; Redis/BullMQ em prod — F4).
// Limite configurável (default 300/min): o fan-out legítimo do frontend derrubava
// carregamentos no teto antigo de 100/min.
const rateLimitPerMin = Number(process.env.RATE_LIMIT_PER_MIN) > 0 ? Number(process.env.RATE_LIMIT_PER_MIN) : 300
app.use('/api', rateLimit({ windowMs: 60 * 1000, max: rateLimitPerMin }))

// Clerk (não exige auth — apenas injeta req.auth; as rotas usam requireRole).
// Resiliência dev: sem chave publishable válida (ex.: .env.local sem CLERK), o middleware
// NÃO é montado — rotas públicas seguem funcionando e o requireRole responde 401/403
// (requireRole/resolveContext tratam a ausência de auth configurada).
const clerkSecretKey = process.env.CLERK_SECRET_KEY

const hasClerkKey = typeof clerkPublishableKey === 'string' && /^pk_(test|live)_/.test(clerkPublishableKey)
if (hasClerkKey) {
  // clockSkewInMs: o relógio da máquina dev pode estar dezenas de segundos atrás
  // do Clerk (drift de NTP observado ~35s em 2026-08-31). Sem tolerância (ou com
  // tolerância menor que o drift), todo token fresco é rejeitado como "iat no
  // futuro" → 401 em toda rota protegida.
  // secretKey explícita: sem ela o @clerk/express valida o token de sessão de forma
  // incompleta em dev cross-origin e rotas autenticadas respondem 401 mesmo com
  // sessão válida (o middleware deixa req.auth desautenticado por baixo do capô).
  app.use(
    clerkMiddleware({
      publishableKey: clerkPublishableKey,
      secretKey: clerkSecretKey,
      clockSkewInMs: 120_000,
    }),
  )
} else {
  console.warn('[auth] CLERK_PUBLISHABLE_KEY ausente/inválida — rotas protegidas responderão 401 (S04)')
}

// Health check — sem auth.
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'sompo-field-risk-api', ts: new Date().toISOString() })
})

// Health check Oracle (S9) — sem auth, somente leitura. Separa a saúde do schema
// do app (FR_*) da telemetria legada; nunca abre conexão sem configuração.
app.get('/api/health/oracle', async (_req, res) => {
  const { getOraclePool, oracleTelemetryConfigured } = await import('./lib/oracle')
  if (!oracleTelemetryConfigured()) {
    res.status(200).json({ oracle: 'disabled', ts: new Date().toISOString() })
    return
  }
  try {
    const pool = await getOraclePool()
    const connection = await pool.getConnection()
    try {
      const [appCount, telCount] = await Promise.all([
        connection.execute("SELECT COUNT(*) AS CNT FROM user_tables WHERE table_name LIKE 'FR\\_%' ESCAPE '\\'"),
        connection.execute(`SELECT COUNT(*) AS CNT FROM all_tables WHERE owner = UPPER(:owner)`, {
          owner: process.env.ORACLE_TELEMETRY_SCHEMA ?? 'RM570574',
        }),
      ])
      const countFrom = (result: { rows?: unknown[] }) => {
        const row = result.rows?.[0] as { CNT?: number } | [number] | undefined
        return Number((row as { CNT?: number } | undefined)?.CNT ?? (Array.isArray(row) ? row[0] : 0) ?? 0)
      }
      res.status(200).json({
        oracle: 'ok',
        appSchemaTables: countFrom(appCount),
        telemetrySchemaReachable: countFrom(telCount) > 0,
        ts: new Date().toISOString(),
      })
    } finally {
      await connection.close()
    }
  } catch (err) {
    res.status(503).json({ oracle: 'error', message: String((err as { message?: unknown })?.message ?? err), ts: new Date().toISOString() })
  }
})

// Rotas do negócio.
mountRoutes(app)

// Storage dev (fotos em disco) — somente fora de produção (F4 troca por S3 real).
if (process.env.NODE_ENV !== 'production') {
  app.use('/dev-storage', devStorageRouter)
}

// Expiração de selos in-process (S2). Desligada por default via env gate; em teste
// nunca sobe (gate off + guarda explícita). O `listen` mora no `index.ts` (fora do
// escopo desta fatia); o scheduler é escopo de processo e para no shutdown.
if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  const schedulerStarted = startSealExpiryScheduler()
  if (schedulerStarted) {
    const shutdown = () => {
      stopSealExpiryScheduler()
    }
    process.once('SIGINT', () => {
      shutdown()
      process.exit(0)
    })
    process.once('SIGTERM', () => {
      shutdown()
      process.exit(0)
    })
  }

  // Worker in-process da fila de evidências (S6). Desligado por default via
  // `EVIDENCE_WORKER_ENABLED`; em teste nunca sobe (gate off + guarda explícita).
  const evidenceQueueStarted = startEvidenceQueue()
  if (evidenceQueueStarted) {
    console.log('[evidence-queue] worker in-process ligado')
    process.once('SIGINT', () => {
      stopEvidenceQueue()
    })
    process.once('SIGTERM', () => {
      stopEvidenceQueue()
    })
  }
}

// 404 + envelope de erro único.
app.use(notFoundHandler)
app.use(errorHandler)
