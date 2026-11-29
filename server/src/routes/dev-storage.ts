/**
 * dev-storage.ts — rotas de storage de DESENVOLVIMENTO (somente NODE_ENV !== production).
 *
 * O `LocalDevStorageClient` devolve URLs `http://localhost:4000/dev-storage/{key}`:
 * - PUT  /dev-storage/:key  → grava os bytes brutos da foto em `server/.dev-storage/`.
 * - GET  /dev-storage/:key  → serve a foto (usado pela UI de evidências).
 *
 * Sem auth porque é dev-only (não montado em produção) e as URLs já são opacas.
 * F4 substitui por S3/CloudFront real (o app.ts nem monta estas rotas em prod).
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express, { Router } from 'express'

const DEV_STORAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.dev-storage')

const CONTENT_TYPES: Record<string, string> = {
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  png: 'image/png',
  heic: 'image/heic',
}

export const devStorageRouter = Router()

/** Impede path traversal: chave sempre relativa (ex.: evidence/{id}.jpeg). */
function safeFile(key: string): string | null {
  if (!key || key.includes('..') || key.includes('\\')) return null
  return path.join(DEV_STORAGE_DIR, key)
}

/** No Express 5 o wildcard `/*key` devolve `req.params.key` como array de segmentos. */
function paramKey(req: import('express').Request): string {
  const raw = (req.params as Record<string, unknown>)['key']
  if (Array.isArray(raw)) return raw.join('/')
  return typeof raw === 'string' ? raw : ''
}

devStorageRouter.put(
  '/*key',
  express.raw({ type: '*/*', limit: '25mb' }),
  async (req, res) => {
    const key = paramKey(req)
    const file = safeFile(key)
    if (!file) {
      res.status(400).json({ ok: false, message: 'chave inválida' })
      return
    }
    try {
      await fs.mkdir(path.dirname(file), { recursive: true })
      await fs.writeFile(file, req.body as Buffer)
      res.status(200).json({ ok: true })
    } catch {
      res.status(500).json({ ok: false, message: 'falha ao gravar evidência' })
    }
  },
)

devStorageRouter.get('/*key', async (req, res) => {
  const key = paramKey(req)
  const file = safeFile(key)
  if (!file) {
    res.status(404).json({ ok: false })
    return
  }
  try {
    const data = await fs.readFile(file)
    const ext = path.extname(key).slice(1).toLowerCase()
    res.setHeader('Content-Type', CONTENT_TYPES[ext] ?? 'application/octet-stream')
    res.setHeader('Cache-Control', 'private, max-age=300')
    // O helmet define `Cross-Origin-Resource-Policy: same-origin` por padrão, o que
    // BLOQUEIA o <img> do frontend (localhost:5173 → localhost:4000). As fotos são
    // servidas cross-origin (S3/CloudFront em prod), então o CORP precisa ser
    // `cross-origin` aqui.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
    res.send(data)
  } catch {
    res.status(404).json({ ok: false })
  }
})
