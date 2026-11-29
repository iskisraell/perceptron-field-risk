/**
 * evidence-phash.test.ts — prova o phash REAL e o guardião de fatos do confirm (S5b/S6).
 *
 * O `POST /api/evidence/confirm` deve ler os BYTES da foto no storage e gravar um
 * phash perceptual derivado da imagem — nunca mais `mock-phash-<hash do uploadId>`.
 * A partir de S6, também recomputa o SHA-256, valida os magic bytes e confere o
 * tamanho real do objeto (`headObject`).
 *
 * A suíte é unit-only (sem banco/Clerk/storage reais): reader, store, storage e auth
 * são mockados, e as imagens são geradas em memória com `jimp`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import express from 'express'
import type { Server } from 'node:http'
import { Jimp } from 'jimp'

import { computePhash } from '../lib/phash'
import { sha256Hex } from '../lib/image-integrity'

const state = {
  uploadMeta: null as
    | {
        uploadId: string
        evidenceId: string
        slot: string
        contentType: string
        sizeBytes: number
        inspectionId: string | null
        ownerClerkId: string
      }
    | null,
  existingEvidence: null as unknown,
  persisted: null as unknown,
  bytes: null as Buffer | null,
  /** Tamanho reportado pelo `headObject` (pode divergir do bytes real em teste). */
  headSizeBytes: 0,
}

const inserted: Array<{ phash: string; sha256: string }> = []

vi.mock('@clerk/express', () => ({
  getAuth: () => ({
    isAuthenticated: true,
    userId: 'user-1',
    sessionClaims: { public_metadata: { role: 'RURAL_USER' } },
  }),
}))

vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    async resolveUser() {
      return { id: 'user-1', role: 'RURAL_USER', orgIds: ['org-1'] }
    }
    async listFarmIdsByOrganizations() {
      return []
    }
    async getIdempotencyRecord() {
      return state.uploadMeta ? { status: 'COMPLETED', requestHash: 'x', responseStatus: 201, responseBody: state.uploadMeta } : null
    }
    async getEvidenceByUploadId() {
      return state.existingEvidence
    }
    async getEvidence() {
      return state.persisted
    }
  },
}))

vi.mock('../lib/oracle-app-store', () => ({
  OracleAppStore: class {
    async withTransaction<T>(cb: (tx: unknown) => Promise<T>): Promise<T> {
      return cb({})
    }
    async insertEvidenceAsset(_tx: unknown, params: { phash: string; sha256: string }) {
      inserted.push({ phash: params.phash, sha256: params.sha256 })
    }
    async markEvidenceDone() {
      /* no-op no teste */
    }
  },
}))

vi.mock('../lib/s3', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/s3')>()
  return {
    ...actual,
    getStorageClient: () => ({
      readBytes: async () => (state.bytes ? { bytes: state.bytes, contentType: 'image/png' } : null),
      headObject: async () => (state.bytes ? { key: 'k', sizeBytes: state.headSizeBytes, contentType: 'image/png' } : null),
    }),
  }
})

import { evidenceRouter } from './evidence'
import { errorHandler, requestIdMiddleware } from '../lib/errors'

const UPLOAD_ID = '123e4567-e89b-42d3-a456-426614174000'
const EVIDENCE_ID = '223e4567-e89b-42d3-a456-426614174000'

let imageBytes: Buffer
let otherImageBytes: Buffer
let server: Server
let base: string

beforeAll(async () => {
  const make = async (leftWhite: boolean) => {
    const image = new Jimp({ width: 64, height: 64, color: 0x000000ff })
    image.scan((x, _y, idx) => {
      const white = leftWhite ? x < 32 : x >= 32
      const value = white ? 255 : 0
      image.bitmap.data[idx] = value
      image.bitmap.data[idx + 1] = value
      image.bitmap.data[idx + 2] = value
      image.bitmap.data[idx + 3] = 255
    })
    return image.getBuffer('image/png')
  }
  imageBytes = Buffer.from(await make(true))
  otherImageBytes = Buffer.from(await make(false))

  const testApp = express()
  testApp.disable('x-powered-by')
  testApp.use(requestIdMiddleware)
  testApp.use(express.json())
  testApp.use(evidenceRouter)
  testApp.use(errorHandler)
  await new Promise<void>((resolve) => {
    server = testApp.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('sem porta efêmera')
  base = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()))
  })
})

function seedValidUpload(bytes: Buffer): void {
  const sha256 = sha256Hex(bytes)
  state.bytes = bytes
  state.headSizeBytes = bytes.length
  state.uploadMeta = {
    uploadId: UPLOAD_ID,
    evidenceId: EVIDENCE_ID,
    slot: 'FRONT_VIEW',
    contentType: 'image/png',
    sizeBytes: bytes.length,
    inspectionId: null,
    ownerClerkId: 'user-1',
  }
  state.persisted = {
    id: EVIDENCE_ID,
    uploadId: UPLOAD_ID,
    inspectionId: null,
    slot: 'FRONT_VIEW',
    status: 'DONE',
    sha256,
    sizeBytes: bytes.length,
    phash: null,
    analyzedAt: new Date('2026-09-13T00:00:00Z'),
  }
}

beforeEach(() => {
  inserted.length = 0
  state.existingEvidence = null
  seedValidUpload(imageBytes)
})

function confirmBody() {
  return {
    uploadId: UPLOAD_ID,
    slot: 'FRONT_VIEW',
    sha256: state.uploadMeta ? sha256Hex(state.bytes ?? Buffer.alloc(0)) : '',
    sizeBytes: state.uploadMeta?.sizeBytes ?? 0,
    sidecar: {
      appId: 'app-1',
      userId: 'user-1',
      deviceId: 'device-1',
      gps: { lat: -21.17, lng: -47.81, accuracyM: 5 },
      timestamp: '2026-09-13T12:00:00-03:00',
      serial: 'SN-123',
    },
  }
}

async function confirm(overrides: Record<string, unknown> = {}): Promise<Response> {
  return fetch(`${base}/confirm`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...confirmBody(), ...overrides }),
  })
}

describe('POST /api/evidence/confirm — phash perceptual real (S5b)', () => {
  it('grava o phash derivado dos BYTES da imagem, não o mock do uploadId', async () => {
    const expected = await computePhash(imageBytes)

    const res = await confirm()
    expect(res.status).toBe(200)

    expect(inserted).toHaveLength(1)
    expect(inserted[0]!.phash).toBe(expected)
    expect(inserted[0]!.phash).toMatch(/^[0-9a-f]{16}$/)
    expect(inserted[0]!.phash).not.toContain('mock-phash')
  })

  it('imagens diferentes produzem phash diferente na confirmação', async () => {
    const first = await computePhash(imageBytes)
    await confirm()

    inserted.length = 0
    seedValidUpload(otherImageBytes)
    const second = await computePhash(otherImageBytes)
    await confirm()

    expect(inserted[0]!.phash).toBe(second)
    expect(first).not.toBe(second)
  })

  it('bytes ausentes no confirm => falha explícita, sem gravar hash falso', async () => {
    state.bytes = null
    const res = await confirm()
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.error.code).toBe('INTERNAL_ERROR')
    expect(inserted).toHaveLength(0)
  })

  it('bytes indecodificáveis => falha explícita, sem gravar hash falso', async () => {
    state.bytes = Buffer.from('não é uma imagem')
    const res = await confirm()
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('VALIDATION_ERROR')
    expect(inserted).toHaveLength(0)
  })

  it('replay idempotente por uploadId não recalcula nem regrava phash', async () => {
    state.existingEvidence = state.persisted
    const res = await confirm()
    expect(res.status).toBe(200)
    expect(inserted).toHaveLength(0)
  })
})

describe('POST /api/evidence/confirm — guardião de fatos (S6)', () => {
  it('sha256 divergente dos bytes reais => 400 e nada gravado', async () => {
    const res = await confirm({ sha256: 'b'.repeat(64) })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('VALIDATION_ERROR')
    expect(body.error.details?.[0]?.field).toBe('sha256')
    expect(inserted).toHaveLength(0)
  })

  it('magic bytes incompatíveis com o contentType => 400 e nada gravado', async () => {
    const garbage = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07])
    seedValidUpload(garbage)
    const res = await confirm()
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('VALIDATION_ERROR')
    expect(body.error.details?.[0]?.field).toBe('contentType')
    expect(inserted).toHaveLength(0)
  })

  it('sizeBytes do headObject divergente => 400 e nada gravado', async () => {
    state.headSizeBytes = imageBytes.length + 4096
    const res = await confirm()
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.code).toBe('VALIDATION_ERROR')
    expect(body.error.details?.[0]?.field).toBe('sizeBytes')
    expect(inserted).toHaveLength(0)
  })

  it('grava o sha256 RECOMPUTADO (não o declarado) quando batem', async () => {
    await confirm()
    expect(inserted).toHaveLength(1)
    expect(inserted[0]!.sha256).toBe(sha256Hex(imageBytes))
  })
})
