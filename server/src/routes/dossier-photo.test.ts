/**
 * dossier-photo.test.ts — fronteira B-1: foto pública do dossiê.
 *
 * Prova que a foto é servida APENAS pela rota do próprio dossiê (gated pelo token),
 * restrita ao LATERAL_VIEW mais recente e a selo ACTIVE. Prova também que o payload
 * ganha só `photoAvailable` (nunca serial/cidade/GPS/operador nem URL de storage).
 *
 * Oracles e storage são mockados (`vi.mock`): a suíte não toca banco nem rede.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'

import { dossierRouter } from './dossier'
import { errorHandler } from '../lib/errors'

interface EvidenceLike {
  id: string
  contentType: string
}

const state = {
  qr: null as { id: string; sealId: string; active: boolean } | null,
  seal: null as { id: string; equipmentId: string; status: string; validUntil?: Date | null } | null,
  equipment: null as {
    id: string
    make: string
    model: string
    fabricationYear: number
    totalOperatingHours: number | null
    currentProfileId: string | null
  } | null,
  lateral: null as EvidenceLike | null,
}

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
      return null
    }
    async listTerminalInspections() {
      return []
    }
    async getLatestLateralEvidence() {
      return state.lateral
    }
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    async withTransaction<T>(cb: (tx: unknown) => Promise<T>): Promise<T> {
      return cb({})
    }
    async writeDossierAccessLog(): Promise<void> {}
  },
}))

vi.mock('../lib/s3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/s3')>()
  return {
    ...actual,
    getStorageClient: () => ({
      readBytes: async () => ({ bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]), contentType: 'image/jpeg' }),
    }),
  }
})

let server: Server
let base: string

beforeEach(async () => {
  const testApp = express()
  testApp.disable('x-powered-by')
  testApp.set('trust proxy', true)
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
    server.close((err) => (err ? reject(err) : resolve()))
  })
})

const TOKEN = 'demo-seal-token-eq-trator-mf-6713-photo'

function seedActive(): void {
  state.qr = { id: 'qr-1', sealId: 'seal-1', active: true }
  state.seal = { id: 'seal-1', equipmentId: 'eq-1', status: 'ACTIVE', validUntil: new Date('2027-03-10T00:00:00Z') }
  state.equipment = {
    id: 'eq-1',
    make: 'Massey Ferguson',
    model: '6713',
    fabricationYear: 2020,
    totalOperatingHours: 2210,
    currentProfileId: null,
  }
  state.lateral = { id: 'ev-1', contentType: 'image/jpeg' }
}

async function getDossier(ip: string): Promise<Response> {
  return fetch(`${base}/public/dossiers/${TOKEN}`, {
    headers: { 'X-Forwarded-For': ip, 'user-agent': 'vitest-photo' },
  })
}

async function getPhoto(ip: string): Promise<Response> {
  return fetch(`${base}/public/dossiers/${TOKEN}/photo`, {
    headers: { 'X-Forwarded-For': ip, 'user-agent': 'vitest-photo' },
  })
}

describe('Dossiê público — foto (B-1)', () => {
  beforeEach(seedActive)

  it('ACTIVE com LATERAL_VIEW anuncia a foto e serve os bytes pela rota do dossiê', async () => {
    const payload = await (await getDossier('10.10.0.1')).json()
    expect(payload.photoAvailable).toBe(true)

    const res = await getPhoto('10.10.0.2')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('image/jpeg')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('x-robots-tag')).toBe('noindex,nofollow')
    // Sem este header o helmet bloqueia o <img> do front (origem diferente): a foto
    // existiria na API mas nunca apareceria na página.
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    const bytes = new Uint8Array(await res.arrayBuffer())
    expect(bytes.length).toBeGreaterThan(0)
  })

  it('sem LATERAL_VIEW: payload não anuncia foto e a rota responde 404 genérico', async () => {
    state.lateral = null
    const payload = await (await getDossier('10.10.0.3')).json()
    expect(payload.photoAvailable).toBe(false)

    const res = await getPhoto('10.10.0.4')
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('token desconhecido não serve a foto (404 genérico)', async () => {
    state.qr = null
    state.seal = null
    const res = await getPhoto('10.10.0.5')
    expect(res.status).toBe(404)
    const body = await res.json()
    expect(body.error.code).toBe('NOT_FOUND')
  })

  it('selo EXPIRED não serve a foto nem a anuncia no payload', async () => {
    state.seal = {
      ...(state.seal as NonNullable<typeof state.seal>),
      status: 'EXPIRED',
      validUntil: new Date('2026-03-10T00:00:00Z'),
    }
    state.qr = { ...(state.qr as NonNullable<typeof state.qr>), active: false }

    const payload = await (await getDossier('10.10.0.6')).json()
    expect(payload.photoAvailable).toBe(false)

    const res = await getPhoto('10.10.0.7')
    expect(res.status).toBe(404)
  })

  it('selo ACTIVE com QR desativado não serve a foto (404)', async () => {
    state.qr = { ...(state.qr as NonNullable<typeof state.qr>), active: false }
    const res = await getPhoto('10.10.0.8')
    expect(res.status).toBe(404)
  })

  it('payload nunca expõe serial/cidade/GPS/operador nem URL de storage', async () => {
    const text = await (await getDossier('10.10.0.9')).text()
    for (const forbidden of [
      'serial',
      'operator',
      'city',
      'region',
      'gps',
      'latitude',
      'longitude',
      'tokenHash',
      'signed',
    ]) {
      expect(text.toLowerCase()).not.toContain(forbidden)
    }
  })
})
