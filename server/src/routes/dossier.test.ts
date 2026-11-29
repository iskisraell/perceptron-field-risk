/**
 * dossier.test.ts — testes HTTP do Dossiê público (D0, api-contract §10.6).
 *
 * Monta uma app Express mínima (só o dossierRouter + errorHandler), sobe um
 * listener efêmero e faz requisições reais com fetch nativo. Os módulos Oracle
 * (`oracle-app-reader` / `oracle-app-store`) são mockados com `vi.mock`, então a
 * suíte prova os estados SEM tocar o Oracle/Postgres nem abrir pool.
 *
 * Cada teste usa um IP distinto (`X-Forwarded-For` + trust proxy) para não
 * contaminar o bucket do rate limit de 10 req/min/IP; o teste de 429 esgota um
 * bucket próprio.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'

import { dossierRouter } from './dossier'
import { errorHandler } from '../lib/errors'

// ---------------------------------------------------------------------------
// Estado controlável (mock dos módulos Oracle — sem banco real)
// ---------------------------------------------------------------------------

interface SealLike {
  id: string
  equipmentId: string
  status: string
  validUntil?: Date | null
}
interface EquipmentLike {
  make: string
  model: string
  fabricationYear: number
  totalOperatingHours: number | null
  currentProfileId: string | null
}
interface ProfileLike {
  assetScore: number
  assetClassification: string
  trend: string
  verdictJson: unknown
}

const state = {
  qr: null as { id: string; sealId: string; active: boolean } | null,
  seal: null as SealLike | null,
  equipment: null as EquipmentLike | null,
  profile: null as ProfileLike | null,
  history: [] as Array<{ inspection: { occurredAt: Date; operationMode: string | null; status: string }; snapshot: { classification: string; riskScore: number } }>,
}
const accessLogs: Array<Record<string, unknown>> = []

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    async getQrTokenByHash() {
      return state.qr
    }
    async getSeal() {
      return state.seal
    }
    async getEquipment() {
      return state.equipment
    }
    async getProfile() {
      return state.profile
    }
    async listTerminalInspections() {
      return state.history
    }
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    async withTransaction<T>(cb: (tx: unknown) => Promise<T>): Promise<T> {
      return cb({})
    }
    async writeDossierAccessLog(_tx: unknown, params: Record<string, unknown>): Promise<void> {
      accessLogs.push(params)
    }
  },
}))

// ---------------------------------------------------------------------------
// Helpers de fixture
// ---------------------------------------------------------------------------

function seedActive(): void {
  state.qr = { id: 'qr-1', sealId: 'seal-1', active: true }
  state.seal = { id: 'seal-1', equipmentId: 'eq-1', status: 'ACTIVE', validUntil: new Date('2027-03-10T00:00:00Z') }
  state.equipment = { make: 'Massey Ferguson', model: '6713', fabricationYear: 2020, totalOperatingHours: 2210, currentProfileId: 'profile-1' }
  state.profile = {
    assetScore: 24,
    assetClassification: 'BAIXO',
    trend: 'MELHORANDO',
    verdictJson: { asset_classification: 'BAIXO', trend: 'MELHORANDO' },
  }
  state.history = [
    {
      inspection: { occurredAt: new Date('2026-03-01T00:00:00Z'), operationMode: 'CAMPO', status: 'APPROVED_SEAL' },
      snapshot: { classification: 'BAIXO', riskScore: 24 },
    },
  ]
  accessLogs.length = 0
}

function seedRevoked(): void {
  seedActive()
  state.seal = { ...(state.seal as SealLike), status: 'REVOKED' }
  state.qr = { ...(state.qr as { id: string; sealId: string; active: boolean }), active: false }
}

function seedExpired(): void {
  seedActive()
  // Espelho do expireSeal real: expireSeal desativa o QR (ACTIVE=0) junto do status EXPIRED.
  state.seal = { ...(state.seal as SealLike), status: 'EXPIRED', validUntil: new Date('2026-03-10T00:00:00Z') }
  state.qr = { ...(state.qr as { id: string; sealId: string; active: boolean }), active: false }
}

function seedSuperseded(): void {
  seedActive()
  state.seal = { ...(state.seal as SealLike), status: 'SUPERSEDED' }
  state.qr = { ...(state.qr as { id: string; sealId: string; active: boolean }), active: false }
}

function seedDraft(): void {
  seedActive()
  state.seal = { ...(state.seal as SealLike), status: 'DRAFT' }
}

// ---------------------------------------------------------------------------
// App + listener efêmero
// ---------------------------------------------------------------------------

let server: Server
let base: string

beforeEach(async () => {
  const testApp = express()
  testApp.disable('x-powered-by')
  testApp.set('trust proxy', true) // X-Forwarded-For → req.ip (rate limit por IP isolado por teste)
  testApp.use(dossierRouter)
  testApp.use(errorHandler)

  await new Promise<void>((resolve) => {
    server = testApp.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('sem porta efêmera')
  base = `http://127.0.0.1:${address.port}`
})

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => {
      if (err) reject(err)
      else resolve()
    })
  })
})

async function getDossier(token: string, ip: string): Promise<Response> {
  return fetch(`${base}/public/dossiers/${encodeURIComponent(token)}`, {
    headers: { 'X-Forwarded-For': ip, 'user-agent': 'vitest-dossier' },
  })
}

// Tokens de teste com ≥ 20 chars (abaixo disso o guardião responde 404 antes de consultar o banco).
const TOKEN_OK = 'demo-seal-token-eq-trator-mf-6713-1'
const TOKEN_UNKNOWN = 'demo-token-que-nao-existe-no-banco-9999'

describe('Dossiê público (HTTP) — D0', () => {
  beforeEach(seedActive)

  it('200 ACTIVE: DTO mínimo + headers anti-abuso + sem campos proibidos', async () => {
    const res = await getDossier(TOKEN_OK, '10.0.0.1')
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-robots-tag')).toBe('noindex,nofollow')

    const body = await res.json()
    expect(body.equipment).toEqual({ make: 'Massey Ferguson', model: '6713', fabricationYear: 2020, totalOperatingHours: 2210 })
    expect(body.profile.assetScore).toBe(24)
    expect(body.profile.assetClassification).toBe('BAIXO')
    expect(body.profile.trend).toBe('MELHORANDO')
    expect(body.profile.seal).toEqual({
      status: 'ACTIVE',
      reason: 'ELIGIBLE',
      validUntil: '2027-03-10T00:00:00.000Z',
    })
    expect(body.inspections).toHaveLength(1)
    expect(body.inspections[0]).toMatchObject({
      operationMode: 'CAMPO',
      classification: 'BAIXO',
      riskScore: 24,
      sealDecision: 'APPROVED_SEAL',
    })
    expect(body.disclaimer).toContain('laudo técnico')
  })

  it('200 ACTIVE nunca expõe campos proibidos (C13/LGPD)', async () => {
    const res = await getDossier(TOKEN_OK, '10.0.0.2')
    const text = await res.text()
    for (const forbidden of [
      'serial',
      'serialNumber',
      'operator',
      'operatorId',
      'city',
      'region',
      'gps',
      'latitude',
      'longitude',
      'revocationReason',
      'sealSignature',
      'raw_response',
      'rawResponse',
      'tokenHash',
    ]) {
      expect(text.toLowerCase()).not.toContain(forbidden)
    }
  })

  it('200 ACTIVE vazio de histórico devolve inspections: []', async () => {
    state.history = []
    const res = await getDossier(TOKEN_OK, '10.0.0.3')
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.inspections).toEqual([])
  })

  it('histórico expõe score por vistoria (D3 — score-over-time), incluindo decisão do selo', async () => {
    state.history = [
      {
        inspection: { occurredAt: new Date('2026-03-01T00:00:00Z'), operationMode: 'CAMPO', status: 'APPROVED_SEAL' },
        snapshot: { classification: 'BAIXO', riskScore: 24 },
      },
      {
        inspection: { occurredAt: new Date('2024-09-15T00:00:00Z'), operationMode: 'TRANSPORTE', status: 'REJECTED' },
        snapshot: { classification: 'ALTO', riskScore: 71 },
      },
    ]
    const res = await getDossier(TOKEN_OK, '10.0.0.21')
    const body = await res.json()
    expect(res.status).toBe(200)
    expect(body.inspections).toHaveLength(2)
    expect(body.inspections[0]).toMatchObject({ date: '2026-03-01T00:00:00.000Z', riskScore: 24, sealDecision: 'APPROVED_SEAL' })
    expect(body.inspections[1]).toMatchObject({ riskScore: 71, sealDecision: 'REJECTED', operationMode: 'TRANSPORTE' })
  })

  it('404 para token curto (<20) antes de consultar o banco', async () => {
    const res = await getDossier('abc', '10.0.0.4')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('404 genérico para token desconhecido (não confirma existência)', async () => {
    state.qr = null
    state.seal = null
    const res = await getDossier(TOKEN_UNKNOWN, '10.0.0.5')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body.error).toMatchObject({ code: 'NOT_FOUND', message: 'Dossiê não encontrado' })
  })

  it('404 de selo REVOKED é idêntico ao de token desconhecido (anti-engenharia)', async () => {
    seedRevoked()
    const revokedRes = await getDossier(TOKEN_OK, '10.0.0.6')
    const revokedBody = await revokedRes.text()

    state.qr = null
    state.seal = null
    const unknownRes = await getDossier(TOKEN_UNKNOWN, '10.0.0.7')
    const unknownBody = await unknownRes.text()

    expect(revokedRes.status).toBe(404)
    expect(unknownRes.status).toBe(404)
    expect(revokedBody).toBe(unknownBody) // mesmo corpo → não revela motivo
    expect(revokedRes.headers.get('cache-control')).toBe('no-store')
  })

  it('EXPIRED serve 200 com reason EXPIRED (QR inativo é o estado normal) — nunca "revogado" (D2)', async () => {
    seedExpired()
    const res = await getDossier(TOKEN_OK, '10.0.0.8')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.profile.seal.status).toBe('EXPIRED')
    expect(body.profile.seal.reason).toBe('EXPIRED')
    expect(body.profile.seal.reason).not.toBe('SEAL_REVOKED')
  })

  it('SUPERSEDED serve 200 com reason SUPERSEDED (substituído ≠ revogado) (D2)', async () => {
    seedSuperseded()
    const res = await getDossier(TOKEN_OK, '10.0.0.11')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.profile.seal.status).toBe('SUPERSEDED')
    expect(body.profile.seal.reason).toBe('SUPERSEDED')
    expect(body.profile.seal.reason).not.toBe('SEAL_REVOKED')
  })

  it('DRAFT nunca é público → 404 genérico (D2)', async () => {
    seedDraft()
    const res = await getDossier(TOKEN_OK, '10.0.0.12')
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('selo ACTIVE com QR inativo → 404 genérico (D2)', async () => {
    seedActive()
    state.qr = { ...(state.qr as { id: string; sealId: string; active: boolean }), active: false }
    const res = await getDossier(TOKEN_OK, '10.0.0.13')
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('429 após esgotar 10 req/min/IP: RATE_LIMITED + Retry-After + headers anti-abuso', async () => {
    const ip = '198.51.100.9'
    let last: Response | null = null
    for (let i = 0; i < 11; i += 1) {
      last = await getDossier(TOKEN_OK, ip)
    }
    expect(last?.status).toBe(429)
    expect(last?.headers.get('retry-after')).toMatch(/^\d+$/)
    expect(last?.headers.get('cache-control')).toBe('no-store') // headers valem também em 429 (D0)
    const body = await last?.json()
    expect(body.error.code).toBe('RATE_LIMITED')
  })

  it('public-key responde {keys:[]} quando a assinatura não está configurada e serve headers anti-abuso', async () => {
    const res = await fetch(`${base}/public-key`, { headers: { 'X-Forwarded-For': '10.0.0.10' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.json()
    expect(body).toEqual({ keys: [] })
  })
})
