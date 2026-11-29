/**
 * evidence-batch.test.ts — perf de leitura em lote em POST /api/evidence/signed-urls.
 *
 * Unit-only: mocka OracleAppReader, Clerk e o storage. Cobre a MESMA regra de escopo
 * do endpoint singular (dono ou assignment do revisor), omissão silenciosa de ids
 * negados/inexistentes e a validação zod do batch.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  getAuth: vi.fn(),
  loadEvidenceBatch: vi.fn(),
  getInspectionFarmIds: vi.fn(),
  getSignedUrl: vi.fn(),
}))

vi.mock('@clerk/express', () => ({ getAuth: (...args: unknown[]) => h.getAuth(...args) }))
vi.mock('../lib/oracle-app-reader', () => ({
  OracleAppReader: class {
    loadEvidenceBatch = h.loadEvidenceBatch
    getInspectionFarmIds = h.getInspectionFarmIds
  },
}))
vi.mock('../lib/s3', () => ({
  getStorageClient: () => ({ getSignedUrl: h.getSignedUrl }),
  extFromContentType: () => 'jpeg',
}))

import { signedUrlsBatchHandler } from './evidence'

function responseMock() {
  return { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() }
}

function evidence(id: string, inspectionId: string | null, ownerClerkId?: string) {
  return {
    id,
    inspectionId,
    uploadId: id,
    slot: 'LATERAL_VIEW',
    contentType: 'image/jpeg',
    sizeBytes: 1,
    sha256: 'a'.repeat(64),
    phash: 'p',
    exifDeclared: ownerClerkId ? { userId: ownerClerkId } : {},
    declaredQuality: 'GOOD',
    status: 'DONE',
    analysisAttempts: 0,
    analyzedAt: null,
    analysisFailure: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  }
}

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

const EV_OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const EV_OTHER = 'aaaaaaaa-0000-4000-8000-000000000002'
const EV_MISSING = 'aaaaaaaa-0000-4000-8000-000000000003'
const EV_R1 = 'bbbbbbbb-0000-4000-8000-000000000001'
const EV_R2 = 'bbbbbbbb-0000-4000-8000-000000000002'

beforeEach(() => {
  vi.clearAllMocks()
  h.getSignedUrl.mockImplementation(async ({ key }: { key: string }) => ({ url: `signed://${key}`, expiresInSeconds: 600 }))
})

describe('POST /api/evidence/signed-urls', () => {
  it('dono recebe a URL; evidência de outro usuário é omitida', async () => {
    h.getAuth.mockReturnValue({ userId: 'clerk-owner' })
    h.loadEvidenceBatch.mockResolvedValue([
      evidence(EV_OWNER, 'i-1', 'clerk-owner'),
      evidence(EV_OTHER, 'i-1', 'clerk-other'),
    ])
    const req = { body: { ids: [EV_OWNER, EV_OTHER, EV_MISSING] }, requestId: 'req-1', ctx: { role: 'RURAL_USER', farmIds: [] } }
    const res = responseMock()

    await signedUrlsBatchHandler(req as never, res as never, vi.fn())

    const urls = res.json.mock.calls[0][0].urls
    expect(Object.keys(urls)).toEqual([EV_OWNER])
    expect(urls[EV_OWNER]).toContain(EV_OWNER)
    expect(h.getSignedUrl).toHaveBeenCalledWith({ key: `evidence/${EV_OWNER}.jpeg`, expiresInSeconds: 600 })
    // Sem checagem de revisor quando o dono já autorizou.
    expect(h.getInspectionFarmIds).not.toHaveBeenCalled()
  })

  it('revisor autoriza por fazenda do escopo e omite fora do escopo', async () => {
    h.getAuth.mockReturnValue({ userId: 'clerk-reviewer' })
    h.loadEvidenceBatch.mockResolvedValue([
      evidence(EV_R1, 'i-1'),
      evidence(EV_R2, 'i-2'),
    ])
    h.getInspectionFarmIds.mockResolvedValue(new Map([['i-1', 'f-1'], ['i-2', 'f-2']]))
    const req = { body: { ids: [EV_R1, EV_R2] }, requestId: 'req-2', ctx: { role: 'SOMPO_REVIEWER', farmIds: ['f-1'] } }
    const res = responseMock()

    await signedUrlsBatchHandler(req as never, res as never, vi.fn())

    expect(h.getInspectionFarmIds).toHaveBeenCalledTimes(1)
    expect(h.getInspectionFarmIds).toHaveBeenCalledWith(expect.arrayContaining(['i-1', 'i-2']))
    expect(Object.keys(res.json.mock.calls[0][0].urls)).toEqual([EV_R1])
  })

  it('rejeita lista vazia (zod min 1)', async () => {
    const req = { body: { ids: [] }, requestId: 'req-3', ctx: { role: 'RURAL_USER', farmIds: [] } }
    await expect(signedUrlsBatchHandler(req as never, responseMock() as never, vi.fn())).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
  })

  it('rejeita mais de 50 ids (zod max 50)', async () => {
    const req = { body: { ids: Array.from({ length: 51 }, (_, index) => uuid(index)) }, requestId: 'req-4', ctx: { role: 'RURAL_USER', farmIds: [] } }
    await expect(signedUrlsBatchHandler(req as never, responseMock() as never, vi.fn())).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    })
  })
})
