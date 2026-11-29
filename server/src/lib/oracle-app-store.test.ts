import { describe, expect, it } from 'vitest'

import { withOracleTransaction, type OracleWriteConnection } from './oracle-transaction'
import { OracleAppStore, runIdempotentOracle, isOracleUniqueViolation } from './oracle-app-store'
import { OracleAppReader } from './oracle-app-reader'

/** Erro que simula uma violação de unique Oracle (ORA-00001). */
function uniqueViolation(): Error & { errorNum: number } {
  const err = new Error('ORA-00001: unique constraint (FR.IDX) violated') as Error & { errorNum: number }
  err.errorNum = 1
  return err
}

interface FakeScriptItem {
  rows?: unknown[]
  rowsAffected?: number
  throwError?: () => Error
}

function fakeConnection(script: FakeScriptItem[]) {
  let index = 0
  const calls: Array<{ sql: string; binds?: Record<string, unknown>; options?: Record<string, unknown> }> = []
  const state = { commitCount: 0, rollbackCount: 0, closeCount: 0 }
  const connection: OracleWriteConnection = {
    async execute(sql, binds, options) {
      calls.push({ sql, binds, options })
      const item = script[index++]
      if (!item) return { rows: [], rowsAffected: 0 }
      if (item.throwError) throw item.throwError()
      return { rows: item.rows ?? [], rowsAffected: item.rowsAffected ?? 0 }
    },
    async commit() {
      state.commitCount += 1
    },
    async rollback() {
      state.rollbackCount += 1
    },
    async close() {
      state.closeCount += 1
    },
  }
  return {
    connection,
    calls,
    get commitCount() {
      return state.commitCount
    },
    get rollbackCount() {
      return state.rollbackCount
    },
    get closeCount() {
      return state.closeCount
    },
  }
}

describe('withOracleTransaction', () => {
  it('confirma no sucesso e fecha a conexão', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const result = await withOracleTransaction(async () => fake.connection, async (tx) => {
      await tx.execute('INSERT INTO FR_FARMS (ID) VALUES (:id)', { id: 'farm-1' })
      return 'ok'
    })
    expect(result).toBe('ok')
    expect(fake.commitCount).toBe(1)
    expect(fake.rollbackCount).toBe(0)
    expect(fake.closeCount).toBe(1)
  })

  it('desfaz tudo (rollback) quando o work lança erro', async () => {
    const fake = fakeConnection([{ throwError: () => new Error('boom') }])
    await expect(
      withOracleTransaction(async () => fake.connection, async (tx) => {
        await tx.execute('INSERT INTO FR_FARMS (ID) VALUES (:id)', { id: 'farm-2' })
      }),
    ).rejects.toThrow('boom')
    expect(fake.rollbackCount).toBe(1)
    expect(fake.commitCount).toBe(0)
    expect(fake.closeCount).toBe(1)
  })
})

describe('OracleAppStore — identidade/tenant', () => {
  it('upsertUser emite MERGE com binds de identidade (inclui FIELD_OPERATOR)', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.upsertUser(tx, {
        id: 'u-1',
        clerkId: 'clerk-1',
        email: 'ana@fazenda.com',
        name: 'Ana',
        role: 'FIELD_OPERATOR',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/MERGE INTO FR_USERS/)
    expect(sql).toMatch(/ON \(u\.CLERK_ID = s\.CLERK_ID\)/)
    expect(binds).toMatchObject({ id: 'u-1', clerkId: 'clerk-1', email: 'ana@fazenda.com', role: 'FIELD_OPERATOR', active: 1 })
  })

  it('upsertUser grava NULL quando o e-mail é vazio (Clerk sem identificador de e-mail)', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.upsertUser(tx, { id: 'u-2', clerkId: 'clerk-2', email: '   ', name: 'Sem Email', role: 'RURAL_USER' })
    })

    expect(fake.calls[0].binds).toMatchObject({ id: 'u-2', clerkId: 'clerk-2', email: null })
  })

  it('deactivateUser desativa o usuário espelhado por clerk_id', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.deactivateUser(tx, 'clerk-1')
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/UPDATE FR_USERS SET ACTIVE = 0 WHERE CLERK_ID = :clerkId/)
    expect(binds).toMatchObject({ clerkId: 'clerk-1' })
  })

  it('addMembership usa MERGE por (ORGANIZATION_ID, USER_ID)', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.addMembership(tx, {
        id: 'm-1',
        organizationId: 'org-1',
        userId: 'u-1',
        role: 'MEMBER',
        status: 'ACTIVE',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/MERGE INTO FR_ORG_MEMBERSHIPS/)
    expect(sql).toMatch(/ON \(m\.ORGANIZATION_ID = s\.ORGANIZATION_ID AND m\.USER_ID = s\.USER_ID\)/)
    expect(binds).toMatchObject({ organizationId: 'org-1', userId: 'u-1', role: 'MEMBER', status: 'ACTIVE' })
  })

  it('createFarm insere com coordenadas e CEP', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.createFarm(tx, {
        id: 'farm-1',
        organizationId: 'org-1',
        name: 'Fazenda Boa Vista',
        uf: 'SP',
        cep: '14000-000',
        lat: -23.5,
        lng: -46.6,
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_FARMS/)
    expect(binds).toMatchObject({ id: 'farm-1', organizationId: 'org-1', uf: 'SP', lat: -23.5, lng: -46.6 })
  })

  it('createEquipment insere o ativo com serial único e modo default', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.createEquipment(tx, {
        id: 'eq-1',
        organizationId: 'org-1',
        currentFarmId: 'farm-1',
        name: 'Trator JD 6M',
        type: 'TRATOR',
        make: 'John Deere',
        model: '6M',
        serialNumber: 'JD-6M-001',
        fabricationYear: 2022,
        totalOperatingHours: 1200.5,
        operationModeDefault: 'CAMPO',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_EQUIPMENT/)
    expect(binds).toMatchObject({
      id: 'eq-1',
      organizationId: 'org-1',
      serialNumber: 'JD-6M-001',
      fabricationYear: 2022,
      totalOperatingHours: 1200.5,
      operationModeDefault: 'CAMPO',
    })
  })

  it('updateEquipmentIdentity só atualiza ativo sem vistoria (guard de status no WHERE) e reporta linhas', async () => {
    const fake = fakeConnection([{ rows: [], rowsAffected: 1 }, { rows: [], rowsAffected: 0 }])
    const store = new OracleAppStore(async () => fake.connection)
    const params = { id: 'eq-1', name: 'T', type: 'Trator', make: 'JD', model: '6M', serialNumber: 'SN-2', fabricationYear: 2022, totalOperatingHours: null }

    const [applied, locked] = await store.withTransaction(async (tx) => [
      await store.updateEquipmentIdentity(tx, params),
      await store.updateEquipmentIdentity(tx, params),
    ])

    expect(applied).toBe(true)
    expect(locked).toBe(false)
    expect(fake.calls[0].sql).toMatch(/UPDATE FR_EQUIPMENT[\s\S]*WHERE ID = :id AND STATUS = 'NEEDS_INITIAL_INSPECTION'/)
    expect(fake.calls[0].binds).toMatchObject({ id: 'eq-1', serialNumber: 'SN-2', totalOperatingHours: null })
  })
})

describe('OracleAppStore — fila de papéis (ADR-0006)', () => {
  it('createRoleRequest insere um pedido PENDING com binds de identidade e papel', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.createRoleRequest(tx, {
        id: 'rr-1',
        userId: 'u-1',
        clerkId: 'clerk-1',
        requestedRole: 'FIELD_OPERATOR',
        note: 'Sou operador de campo',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_ROLE_REQUESTS/)
    expect(sql).toMatch(/STATUS, NOTE/)
    expect(sql).toMatch(/'PENDING'/)
    expect(binds).toMatchObject({
      id: 'rr-1',
      userId: 'u-1',
      clerkId: 'clerk-1',
      requestedRole: 'FIELD_OPERATOR',
      note: 'Sou operador de campo',
    })
  })

  it('decideRoleRequest atualiza somente PENDING e retorna false quando nenhuma linha casa (rowcount 0)', async () => {
    const fake = fakeConnection([{ rows: [], rowsAffected: 0 }])
    const store = new OracleAppStore(async () => fake.connection)

    const applied = await store.withTransaction((tx) =>
      store.decideRoleRequest(tx, { id: 'rr-1', status: 'APPROVED', decidedBy: 'admin-1', decisionNote: 'ok' }),
    )

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/UPDATE FR_ROLE_REQUESTS/)
    expect(sql).toMatch(/WHERE ID = :id AND STATUS = 'PENDING'/)
    expect(binds).toMatchObject({ id: 'rr-1', status: 'APPROVED', decidedBy: 'admin-1', decisionNote: 'ok' })
    expect(applied).toBe(false)
  })

  it('decideRoleRequest retorna true quando a linha PENDING é atualizada', async () => {
    const fake = fakeConnection([{ rows: [], rowsAffected: 1 }])
    const store = new OracleAppStore(async () => fake.connection)

    const applied = await store.withTransaction((tx) =>
      store.decideRoleRequest(tx, { id: 'rr-2', status: 'REJECTED', decidedBy: 'admin-1' }),
    )

    expect(applied).toBe(true)
    expect(fake.calls[0].binds).toMatchObject({ id: 'rr-2', status: 'REJECTED', decisionNote: null })
  })

  it('lockUserForUpdate trava a linha do usuário (serializa o bootstrap)', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction((tx) => store.lockUserForUpdate(tx, 'u-1'))

    expect(fake.calls[0].sql).toMatch(/SELECT ID FROM FR_USERS WHERE ID = :userId FOR UPDATE/)
    expect(fake.calls[0].binds).toMatchObject({ userId: 'u-1' })
  })

  it('findOwnedFarmOrg devolve a org FARM com membership OWNER/ADMIN ACTIVE', async () => {
    const fake = fakeConnection([{ rows: [{ ID: 'org-1', NAME: 'Fazenda Boa Vista' }] }])
    const store = new OracleAppStore(async () => fake.connection)

    const org = await store.withTransaction((tx) => store.findOwnedFarmOrg(tx, 'u-1'))

    expect(org).toEqual({ id: 'org-1', name: 'Fazenda Boa Vista' })
    expect(fake.calls[0].sql).toMatch(/INNER JOIN FR_ORG_MEMBERSHIPS/)
    expect(fake.calls[0].sql).toMatch(/m\.ROLE IN \('OWNER', 'ADMIN'\)/)
    expect(fake.calls[0].sql).toMatch(/o\.TYPE = 'FARM'/)
  })

  it('findOwnedFarmOrg devolve null quando o usuário não tem org própria', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    const org = await store.withTransaction((tx) => store.findOwnedFarmOrg(tx, 'u-2'))

    expect(org).toBeNull()
  })

  it('revertRoleRequestDecision volta APPROVED → PENDING somente na linha afetada', async () => {
    const fake = fakeConnection([{ rows: [], rowsAffected: 1 }])
    const store = new OracleAppStore(async () => fake.connection)

    const reverted = await store.withTransaction((tx) => store.revertRoleRequestDecision(tx, 'rr-1'))

    expect(reverted).toBe(true)
    expect(fake.calls[0].sql).toMatch(/WHERE ID = :id AND STATUS = 'APPROVED'/)
    expect(fake.calls[0].sql).toMatch(/SET STATUS = 'PENDING'/)
  })
})

describe('OracleAppStore — vistoria base', () => {  it('insere DRAFT, promove SUBMITTED, grava checklist e vincula evidências na mesma tx', async () => {
    const fake = fakeConnection([{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.createInspectionBase(tx, {
        inspectionId: 'insp-1',
        equipmentId: 'eq-1',
        farmId: 'farm-1',
        operatorId: 'u-1',
        clientRequestId: 'cr-1',
        operationMode: 'CAMPO',
        occurredAt: new Date('2026-08-27T12:00:00Z'),
        gps: { lat: -23.5, lng: -46.6, accuracyM: 4.2 },
        sidecarJson: { serial: 'JD-6M-001', deviceId: 'device-1' },
        contextJson: { modo: 'CAMPO' },
        checklist: [{ itemCode: 'NO_VISIBLE_LEAK', passed: true }],
        evidenceAssetIds: ['ev-1', 'ev-2'],
      })
    })

    expect(fake.calls[0].sql).toMatch(/INSERT INTO FR_INSPECTIONS/)
    expect(fake.calls[0].binds).toMatchObject({
      id: 'insp-1',
      clientRequestId: 'cr-1',
      operationMode: 'CAMPO',
      gpsLat: -23.5,
      sidecarJson: { val: JSON.stringify({ serial: 'JD-6M-001', deviceId: 'device-1' }) },
      contextJson: { val: JSON.stringify({ modo: 'CAMPO' }) },
    })

    expect(fake.calls[1].sql).toMatch(/UPDATE FR_INSPECTIONS SET STATUS = 'SUBMITTED', SUBMITTED_AT = :submittedAt WHERE ID = :id/)
    expect(fake.calls[1].binds).toMatchObject({ id: 'insp-1' })

    expect(fake.calls[2].sql).toMatch(/INSERT INTO FR_INSPECTION_CHECKLIST/)
    expect(fake.calls[2].binds).toMatchObject({ inspectionId: 'insp-1', itemCode: 'NO_VISIBLE_LEAK', passed: 1 })

    expect(fake.calls[3].sql).toMatch(
      /UPDATE FR_EVIDENCE_ASSETS SET INSPECTION_ID = :inspectionId\s+WHERE ID IN \(:evidence0, :evidence1\) AND STATUS = 'DONE' AND INSPECTION_ID IS NULL/,
    )
    expect(fake.calls[3].binds).toMatchObject({ inspectionId: 'insp-1', evidence0: 'ev-1', evidence1: 'ev-2' })
  })

  it('escreve auditoria com JSON→CLOB', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.writeAudit(tx, {
        entityType: 'seal',
        entityId: 'seal-1',
        actorId: 'u-1',
        action: 'SEAL_REVOKE',
        before: { status: 'ACTIVE' },
        after: { status: 'REVOKED', reason: 'fraude' },
        requestId: 'req-1',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_AUDIT_LOG/)
    expect(binds).toMatchObject({
      entityType: 'seal',
      entityId: 'seal-1',
      action: 'SEAL_REVOKE',
      beforeJson: { val: JSON.stringify({ status: 'ACTIVE' }) },
      afterJson: { val: JSON.stringify({ status: 'REVOKED', reason: 'fraude' }) },
      requestId: 'req-1',
    })
  })
})

describe('OracleAppStore — selo e dossiê', () => {
  it('revokeSeal aplica a revogação em 3 escritas na mesma tx', async () => {
    const fake = fakeConnection([
      { rows: [{ ID: 'seal-1', STATUS: 'ACTIVE', EQUIPMENT_ID: 'eq-1' }] },
      { rowsAffected: 1 }, // UPDATE FR_SEALS
      { rowsAffected: 1 }, // UPDATE FR_QR_TOKENS
      { rowsAffected: 1 }, // UPDATE FR_EQUIPMENT
    ])
    const store = new OracleAppStore(async () => fake.connection)

    const result = await store.withTransaction(async (tx) => {
      return store.revokeSeal(tx, { sealId: 'seal-1', revokedByClerkId: 'clerk-1', reason: 'fraude' })
    })

    expect(result).toEqual({ sealId: 'seal-1', applied: true, status: 'REVOKED' })
    expect(fake.calls[0].sql).toMatch(/SELECT ID, STATUS, EQUIPMENT_ID FROM FR_SEALS/)
    expect(fake.calls[1].sql).toMatch(/UPDATE FR_SEALS\s+SET STATUS = 'REVOKED'/)
    expect(fake.calls[1].binds).toMatchObject({ reason: 'fraude', revokedBy: 'clerk-1', id: 'seal-1' })
    expect(fake.calls[2].sql).toMatch(/UPDATE FR_QR_TOKENS SET ACTIVE = 0/)
    expect(fake.calls[3].sql).toMatch(/UPDATE FR_EQUIPMENT SET STATUS = 'SEAL_EXPIRED', CURRENT_SEAL_ID = NULL/)
  })

  it('revokeSeal é no-op idempotente para selo já REVOKED', async () => {
    const fake = fakeConnection([{ rows: [{ ID: 'seal-1', STATUS: 'REVOKED', EQUIPMENT_ID: 'eq-1' }] }])
    const store = new OracleAppStore(async () => fake.connection)

    const result = await store.withTransaction(async (tx) => {
      return store.revokeSeal(tx, { sealId: 'seal-1', revokedByClerkId: 'clerk-1', reason: 'fraude' })
    })

    expect(result).toEqual({ sealId: 'seal-1', applied: false, status: 'REVOKED' })
    expect(fake.calls).toHaveLength(1)
  })

  it('rotateQrToken desativa o token ativo e insere o novo com o hash e EXPIRES_AT', async () => {
    const fake = fakeConnection([
      { rows: [{ ID: 'seal-1', STATUS: 'ACTIVE' }] }, // SELECT ... FOR UPDATE
      { rowsAffected: 1 }, // UPDATE FR_QR_TOKENS (desativa)
      { rows: [] }, // INSERT FR_QR_TOKENS
    ])
    const store = new OracleAppStore(async () => fake.connection)
    const expiresAt = new Date('2027-08-27T12:00:00Z')

    await store.withTransaction((tx) =>
      store.rotateQrToken(tx, { id: 'qr-new', sealId: 'seal-1', tokenHash: 'a'.repeat(64), expiresAt }),
    )

    expect(fake.calls[0].sql).toMatch(/SELECT ID, STATUS FROM FR_SEALS WHERE ID = :sealId FOR UPDATE/)
    expect(fake.calls[1].sql).toMatch(/UPDATE FR_QR_TOKENS SET ACTIVE = 0, REVOKED_AT = :revokedAt WHERE SEAL_ID = :sealId AND ACTIVE = 1/)
    expect(fake.calls[1].binds).toMatchObject({ sealId: 'seal-1' })
    expect(fake.calls[2].sql).toMatch(/INSERT INTO FR_QR_TOKENS \(ID, SEAL_ID, TOKEN_HASH, ACTIVE, EXPIRES_AT\)/)
    expect(fake.calls[2].binds).toMatchObject({ id: 'qr-new', sealId: 'seal-1', tokenHash: 'a'.repeat(64) })
    expect((fake.calls[2].binds?.expiresAt as { val?: Date } | undefined)?.val).toEqual(expiresAt)
  })

  it('rotateQrToken recusa selo que deixou de ser ACTIVE (revogado entre a rota e o lock)', async () => {
    const fake = fakeConnection([{ rows: [{ ID: 'seal-1', STATUS: 'REVOKED' }] }])
    const store = new OracleAppStore(async () => fake.connection)

    await expect(
      store.withTransaction((tx) =>
        store.rotateQrToken(tx, { id: 'qr-new', sealId: 'seal-1', tokenHash: 'a'.repeat(64), expiresAt: null }),
      ),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
    expect(fake.calls.some((c) => /INSERT INTO FR_QR_TOKENS/.test(c.sql))).toBe(false)
  })

  it('resetAppData limpa espelhos e TRUNCATE em ordem de FK (SEALS antes dos parents)', async () => {
    const fake = fakeConnection([])
    const store = new OracleAppStore(async () => fake.connection)

    await store.resetAppData()

    expect(fake.calls[0].sql).toMatch(/UPDATE FR_EQUIPMENT SET CURRENT_SEAL_ID = NULL, CURRENT_PROFILE_ID = NULL/)
    const truncates = fake.calls.map((c) => c.sql)
    const idx = (t: string) => truncates.findIndex((sql) => sql.includes(`TRUNCATE TABLE ${t}`))
    expect(truncates[1]).toContain('TRUNCATE TABLE FR_DOSSIER_ACCESS_LOGS')
    expect(truncates[2]).toContain('TRUNCATE TABLE FR_QR_TOKENS')
    expect(idx('FR_SEALS')).toBeGreaterThan(idx('FR_QR_TOKENS'))
    // SEALS (e seus filhos) antes das tabelas-pai que ele referencia.
    expect(idx('FR_SEALS')).toBeLessThan(idx('FR_SCORE_SNAPSHOTS'))
    expect(idx('FR_SEALS')).toBeLessThan(idx('FR_EQUIPMENT_PROFILES'))
    expect(idx('FR_SEALS')).toBeLessThan(idx('FR_REVIEWER_DECISIONS'))
    // Fila de papéis (ADR-0006) também é limpa no sandbox.
    expect(idx('FR_ROLE_REQUESTS')).toBeGreaterThan(0)
    expect(fake.calls.length).toBe(16) // 1 UPDATE + 15 TRUNCATE
  })

  it('writeDossierAccessLog insere no log de acesso público', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.writeDossierAccessLog(tx, {
        sealId: 'seal-1',
        tokenHash: 'hash',
        ipHash: 'ip-hash',
        userAgent: 'ua',
        result: 'SERVED',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_DOSSIER_ACCESS_LOGS/)
    expect(binds).toMatchObject({ sealId: 'seal-1', tokenHash: 'hash', ipHash: 'ip-hash', result: 'SERVED' })
  })
})

describe('OracleAppStore — pipeline (S1·d)', () => {
  it('insertGeminiAnalysis persiste com binds JSON→CLOB', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.insertGeminiAnalysis(tx, {
        id: 'g-1', inspectionId: 'i-1', attempt: 1, model: 'mock', modelVersion: null, finishReason: 'OK',
        riskScore: 72, classification: 'MODERADO', aiConfidence: 0.9, needsHumanReview: false,
        recommendation: 'Revisar', axisFactors: {}, divergence: [], evidenceFlags: [], rawResponse: { riskScore: 72 },
        promptHash: 'ph', promptVersion: 'v1', schemaVersion: 'v1', rubricVersion: '1.0', generationConfig: { temperature: 0, topP: 1, seed: 0 }, photoHashes: null,
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_GEMINI_ANALYSES/)
    expect(binds).toMatchObject({ id: 'g-1', inspectionId: 'i-1', riskScore: 72, needsHumanReview: 0, modelVersion: 'UNKNOWN' })
    expect(binds?.axisFactors).toMatchObject({ val: JSON.stringify({}), type: expect.anything() })
  })

  it('insertScoreSnapshot persiste com hash chain', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.insertScoreSnapshot(tx, {
        id: 's-1', inspectionId: 'i-1', geminiAnalysisId: 'g-1', riskScore: 72, classification: 'MODERADO',
        axisFactors: {}, divergence: [], evidenceFlags: [], recommendation: null, aiConfidence: 0.9,
        needsHumanReview: false, guardianVerdicts: [], guardianReviewRequired: false, criticalFailuresCount: 0,
        rowHash: 'row1', prevHash: 'prev1', promptHash: 'ph', promptVersion: 'v1', schemaVersion: 'v1',
        rubricVersion: '1.0', generationConfig: { temperature: 0, topP: 1, seed: 0 }, photoHashes: null, configHash: 'ch',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_SCORE_SNAPSHOTS/)
    expect(binds).toMatchObject({ id: 's-1', rowHash: 'row1', prevHash: 'prev1', criticalFailuresCount: 0 })
  })

  it('persistEquipmentProfile insere, supersede o vigente e atualiza o espelho', async () => {
    const fake = fakeConnection([
      { rows: [{ WINDOW: JSON.stringify({ included_count: 1, min_at: 'old', max_at: 'old' }) }] }, // current profile window
      { rows: [] }, // UPDATE supersede
      { rows: [] }, // INSERT
      { rows: [] }, // UPDATE equipment mirror
    ])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.persistEquipmentProfile(tx, {
        id: 'p-1', equipmentId: 'eq-1', recomputeReason: 'SNAPSHOT_CLOSED', recomputeKey: 'k', configHash: 'ch',
        profileVersion: 'perfil-v1', window: { included_count: 1, min_at: 'a', max_at: 'b' }, verdictJson: {},
        assetScore: 40, assetClassification: 'MODERADO', trend: 'ESTAVEL', sealEligible: false, aiConfidence: 0.8,
        needsHumanReview: false, model: 'mock', modelVersion: 'v1', finishReason: 'OK', rowHash: 'row', prevHash: null,
      })
    })

    expect(fake.calls[0].sql).toMatch(/SELECT WINDOW FROM FR_EQUIPMENT_PROFILES/)
    expect(fake.calls[1].sql).toMatch(/UPDATE FR_EQUIPMENT_PROFILES SET SUPERSEDED_BY = :newId/)
    expect(fake.calls[2].sql).toMatch(/INSERT INTO FR_EQUIPMENT_PROFILES/)
    expect(fake.calls[3].sql).toMatch(/UPDATE FR_EQUIPMENT SET CURRENT_PROFILE_ID = :profileId/)
  })

  it('updateInspectionStatus e getLastSnapshotPrevHash', async () => {
    const fake = fakeConnection([{ rows: [] }, { rows: [{ ROW_HASH: 'hash-1' }] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.updateInspectionStatus(tx, { id: 'i-1', status: 'PENDING_REVIEW', processedAt: new Date() })
    })
    const prev = await store.withTransaction((tx) => store.getLastSnapshotPrevHash(tx, 'eq-1'))

    expect(fake.calls[0].sql).toMatch(/UPDATE FR_INSPECTIONS SET STATUS = :status, PROCESSED_AT = :processedAt/)
    expect(fake.calls[1].sql).toMatch(/SELECT s.ROW_HASH FROM FR_SCORE_SNAPSHOTS s/)
    expect(prev).toBe('hash-1')
  })
})

describe('OracleAppStore — início atômico de operação', () => {
  it('cria, inicia e registra o evento em uma única transação', async () => {
    const fake = fakeConnection([
      { rows: [] }, // lock do equipamento
      { rows: [] }, // nenhum turno aberto
      { rows: [] }, // INSERT
      { rowsAffected: 1 }, // START_PENDING -> ACTIVE
      { rows: [] }, // evento STARTED
      { rows: [] }, // auditoria
    ])
    const store = new OracleAppStore(async () => fake.connection)
    const startedAt = new Date('2026-08-27T12:00:00Z')

    const result = await store.withTransaction((tx) => store.startOperation(tx, {
      id: 'op-1',
      organizationId: 'org-1',
      farmId: 'farm-1',
      equipmentId: 'eq-1',
      operatorId: 'user-1',
      startedAt,
      requestId: 'req-1',
    }))

    expect(result).toEqual({ operationId: 'op-1', created: true })
    expect(fake.calls).toHaveLength(6)
    expect(fake.calls[0].sql).toMatch(/SELECT ID FROM FR_EQUIPMENT WHERE ID = :equipmentId FOR UPDATE/)
    expect(fake.calls[1].sql).toMatch(/STATUS IN \('START_PENDING', 'ACTIVE', 'PAUSED'\)/)
    expect(fake.calls[2].sql).toMatch(/INSERT INTO FR_OPERATIONS/)
    expect(fake.calls[3].sql).toMatch(/UPDATE FR_OPERATIONS/)
    expect(fake.calls[4].sql).toMatch(/INSERT INTO FR_OPERATION_EVENTS/)
    expect(fake.calls[5].sql).toMatch(/INSERT INTO FR_AUDIT_LOG/)
  })

  it('reaproveita o turno aberto do mesmo operador em vez de criar outra linha', async () => {
    const fake = fakeConnection([
      { rows: [] },
      { rows: [{ ID: 'op-existing', OPERATOR_ID: 'user-1', STATUS: 'ACTIVE' }] },
    ])
    const store = new OracleAppStore(async () => fake.connection)

    const result = await store.withTransaction((tx) => store.startOperation(tx, {
      id: 'op-new',
      organizationId: 'org-1',
      farmId: 'farm-1',
      equipmentId: 'eq-1',
      operatorId: 'user-1',
      startedAt: new Date(),
    }))

    expect(result).toEqual({ operationId: 'op-existing', created: false })
    expect(fake.calls).toHaveLength(2)
  })

  it('bloqueia o mesmo equipamento quando outro operador já está usando', async () => {
    const fake = fakeConnection([
      { rows: [] },
      { rows: [{ ID: 'op-existing', OPERATOR_ID: 'other-user', STATUS: 'ACTIVE' }] },
    ])
    const store = new OracleAppStore(async () => fake.connection)

    await expect(
      store.withTransaction((tx) => store.startOperation(tx, {
        id: 'op-new',
        organizationId: 'org-1',
        farmId: 'farm-1',
        equipmentId: 'eq-1',
        operatorId: 'user-1',
        startedAt: new Date(),
      })),
    ).rejects.toMatchObject({ code: 'STATE_CONFLICT' })
  })
})

describe('runIdempotentOracle', () => {
  it('reserva a chave, executa o work e marca COMPLETED', async () => {
    const fake = fakeConnection([{ rows: [] }, { rows: [] }, { rows: [] }])
    const result = await runIdempotentOracle(async () => fake.connection, {
      resourceType: 'inspection',
      key: 'k-1',
      requestHash: 'h-1',
      work: async () => ({ status: 201, body: { id: 'insp-1' } }),
    })

    expect(result).toEqual({ status: 201, body: { id: 'insp-1' }, replay: false })
    expect(fake.calls[0].sql).toMatch(
      /SELECT KEY_HASH, REQUEST_HASH, STATUS, RESPONSE_STATUS, RESPONSE_BODY, EXPIRES_AT\s+FROM FR_IDEMPOTENCY_KEYS/,
    )
    expect(fake.calls[1].sql).toMatch(/INSERT INTO FR_IDEMPOTENCY_KEYS/)
    expect(fake.calls[1].binds).toMatchObject({ resourceType: 'inspection', requestHash: 'h-1' })
    expect(fake.calls[2].sql).toMatch(/UPDATE FR_IDEMPOTENCY_KEYS\s+SET STATUS = 'COMPLETED'/)
    expect(fake.calls[2].binds).toMatchObject({ status: 201, body: { val: JSON.stringify({ id: 'insp-1' }) } })
    // Duas conexões: reserva (commit) + complete (commit) — nenhuma fica presa no pool.
    expect(fake.closeCount).toBe(2)
  })

  it('reivindica chave IN_PROGRESS expirada (work nunca completou)', async () => {
    const past = new Date(Date.now() - 60 * 60 * 1000)
    const fake = fakeConnection([
      { rows: [{ KEY_HASH: 'hash', REQUEST_HASH: 'h-1', STATUS: 'IN_PROGRESS', RESPONSE_STATUS: null, RESPONSE_BODY: null, EXPIRES_AT: past }] },
      { rows: [] }, // DELETE da chave presa
      { rows: [] }, // INSERT reserva
      { rows: [] }, // UPDATE complete
    ])

    const result = await runIdempotentOracle(async () => fake.connection, {
      resourceType: 'inspection',
      key: 'k-1',
      requestHash: 'h-1',
      work: async () => ({ status: 201, body: { id: 'insp-1' } }),
    })

    expect(result.replay).toBe(false)
    expect(result.status).toBe(201)
    expect(fake.calls[0].sql).toMatch(/SELECT KEY_HASH/)
    expect(fake.calls[1].sql).toMatch(/DELETE FROM FR_IDEMPOTENCY_KEYS WHERE KEY_HASH = :keyHash/)
    expect(fake.calls[2].sql).toMatch(/INSERT INTO FR_IDEMPOTENCY_KEYS/)
    expect(fake.calls[3].sql).toMatch(/UPDATE FR_IDEMPOTENCY_KEYS\s+SET STATUS = 'COMPLETED'/)
  })

  it('faz replay de chave COMPLETED com o corpo armazenado', async () => {
    const fake = fakeConnection([
      {
        rows: [
          {
            KEY_HASH: 'hash',
            REQUEST_HASH: 'h-1',
            STATUS: 'COMPLETED',
            RESPONSE_STATUS: 200,
            RESPONSE_BODY: '{"id":"insp-1"}',
          },
        ],
      },
    ])
    const result = await runIdempotentOracle(async () => fake.connection, {
      resourceType: 'inspection',
      key: 'k-1',
      requestHash: 'h-1',
      work: async () => ({ status: 201, body: { id: 'outro' } }),
    })

    expect(result).toEqual({ status: 200, body: { id: 'insp-1' }, replay: true })
    expect(fake.closeCount).toBe(1)
  })

  it('rejeita com 409 quando a mesma chave tem corpo diferente', async () => {
    const fake = fakeConnection([
      {
        rows: [
          {
            KEY_HASH: 'hash',
            REQUEST_HASH: 'h-1',
            STATUS: 'COMPLETED',
            RESPONSE_STATUS: 200,
            RESPONSE_BODY: '{}',
          },
        ],
      },
    ])

    await expect(
      runIdempotentOracle(async () => fake.connection, {
        resourceType: 'inspection',
        key: 'k-1',
        requestHash: 'corpo-diferente',
        work: async () => ({ status: 201, body: {} }),
      }),
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' })
  })

  it('trata corrida no INSERT (unique violation) e recursa até reservar', async () => {
    const fake = fakeConnection([
      { rows: [] }, // 1º SELECT — chave não existe
      { throwError: uniqueViolation }, // 1º INSERT — corrida
      { rows: [] }, // 2º SELECT (recursão)
      { rows: [] }, // 2º INSERT — sucesso
      { rows: [] }, // UPDATE COMPLETED
    ])

    const result = await runIdempotentOracle(async () => fake.connection, {
      resourceType: 'inspection',
      key: 'k-1',
      requestHash: 'h-1',
      work: async () => ({ status: 201, body: { id: 'insp-1' } }),
    })

    expect(result.replay).toBe(false)
    expect(result.status).toBe(201)
    expect(fake.calls).toHaveLength(5)
  })
})

describe('OracleAppStore — paridade de escrita (S9/F2)', () => {
  it('insertEvidenceAsset insere com exifDeclared→CLOB e status QUEUED', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.insertEvidenceAsset(tx, {
        id: 'ev-1',
        inspectionId: null,
        uploadId: 'up-1',
        slot: 'FRONT_VIEW',
        contentType: 'image/jpeg',
        sizeBytes: 1024,
        sha256: 'a'.repeat(64),
        phash: 'mock-phash-1',
        exifDeclared: { serial: 'JD-6M-001' },
        declaredQuality: 'GOOD',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_EVIDENCE_ASSETS/)
    expect(binds).toMatchObject({ id: 'ev-1', uploadId: 'up-1', status: 'QUEUED' })
    expect(binds?.exifDeclared).toMatchObject({ val: JSON.stringify({ serial: 'JD-6M-001' }) })
  })

  it('markEvidenceDone transiciona QUEUED → DONE com analyzed_at', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.markEvidenceDone(tx, { id: 'ev-1', analyzedAt: new Date('2026-08-27T12:00:00Z') })
    })

    expect(fake.calls[0].sql).toMatch(/UPDATE FR_EVIDENCE_ASSETS SET STATUS = 'DONE', ANALYZED_AT = :analyzedAt WHERE ID = :id/)
  })

  it('markEvidenceFailed grava FAILED + motivo e incrementa attempts (S-C)', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction((tx) =>
      store.markEvidenceFailed(tx, { id: 'ev-1', reason: 'Gemini indisponível', attemptedAt: new Date('2026-09-15T12:00:00Z') }),
    )

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/SET STATUS = 'FAILED', ANALYSIS_FAILURE = :reason/)
    expect(sql).toMatch(/ANALYSIS_ATTEMPTS = ANALYSIS_ATTEMPTS \+ 1/)
    expect(binds).toMatchObject({ id: 'ev-1', reason: 'Gemini indisponível' })
  })

  it('markEvidenceFailed trunca o motivo em 500 caracteres (VARCHAR2(500))', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction((tx) =>
      store.markEvidenceFailed(tx, { id: 'ev-1', reason: 'x'.repeat(700), attemptedAt: new Date() }),
    )

    expect(fake.calls[0].binds?.reason).toHaveLength(500)
  })

  it('reprocessEvidence devolve à fila limpando ANALYZED_AT e ANALYSIS_FAILURE (S-C)', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction((tx) => store.reprocessEvidence(tx, 'ev-1'))

    expect(fake.calls[0].sql).toMatch(/SET STATUS = 'QUEUED', ANALYZED_AT = NULL, ANALYSIS_FAILURE = NULL/)
    expect(fake.calls[0].binds).toMatchObject({ id: 'ev-1' })
  })

  it('recordIdempotencyKey insere registro COMPLETED com response_body CLOB', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.recordIdempotencyKey(tx, {
        keyHash: 'hash',
        resourceType: 'evidence.sign-upload',
        requestHash: 'req-hash',
        status: 'COMPLETED',
        responseStatus: 201,
        responseBody: { uploadId: 'up-1', s3Key: 'evidence/ev-1.jpeg' },
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_IDEMPOTENCY_KEYS/)
    expect(binds).toMatchObject({ keyHash: 'hash', resourceType: 'evidence.sign-upload', responseStatus: 201 })
    expect(binds?.responseBody).toMatchObject({ val: JSON.stringify({ uploadId: 'up-1', s3Key: 'evidence/ev-1.jpeg' }) })
  })

  it('insertReviewerDecision + transitionInspectionToDecision na mesma tx', async () => {
    const fake = fakeConnection([{ rows: [] }, { rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.insertReviewerDecision(tx, {
        id: 'dec-1',
        inspectionId: 'insp-1',
        reviewerId: 'rev-1',
        requestId: 'req-1',
        decision: 'APPROVED_SEAL',
        comments: '',
        evidenceReviewed: ['ev-1', 'ev-2'],
        decisionHash: 'h'.repeat(64),
      })
      await store.transitionInspectionToDecision(tx, { id: 'insp-1', status: 'APPROVED_SEAL', completedAt: new Date('2026-08-27T12:00:00Z') })
    })

    expect(fake.calls[0].sql).toMatch(/INSERT INTO FR_REVIEWER_DECISIONS/)
    expect(fake.calls[0].binds).toMatchObject({ decision: 'APPROVED_SEAL', decisionHash: 'h'.repeat(64) })
    expect(fake.calls[1].sql).toMatch(/UPDATE FR_INSPECTIONS SET STATUS = :status, COMPLETED_AT = :completedAt WHERE ID = :id/)
    expect(fake.calls[1].binds).toMatchObject({ id: 'insp-1', status: 'APPROVED_SEAL' })
  })

  it('issueSeal emite selo ACTIVE + QR + espelho do equipamento (APPROVED_SEAL)', async () => {
    const fake = fakeConnection([
      { rows: [{ EQUIPMENT_ID: 'eq-1', OCCURRED_AT: '2026-08-27T12:00:00.000Z' }] }, // vistoria
      { rows: [{ ID: 'snap-1' }] }, // snapshot
      { rows: [] }, // nenhum selo ativo
      { rows: [] }, // INSERT FR_SEALS
      { rows: [] }, // INSERT FR_QR_TOKENS
      { rows: [] }, // UPDATE FR_EQUIPMENT
    ])
    const store = new OracleAppStore(async () => fake.connection)

    const result = await store.withTransaction((tx) =>
      store.issueSeal(tx, { id: 'seal-1', inspectionId: 'insp-1', reviewerDecisionId: 'dec-1', issuedByClerkId: 'clerk-1' }),
    )

    expect(result.status).toBe('ACTIVE')
    expect(result.rawToken.length).toBeGreaterThan(20)
    expect(fake.calls[0].options).toMatchObject({ outFormat: expect.any(Number) })
    expect(fake.calls[1].options).toMatchObject({ outFormat: expect.any(Number) })
    expect(fake.calls[2].options).toMatchObject({ outFormat: expect.any(Number) })
    expect(fake.calls[2].sql).toMatch(/SELECT ID, STATUS, VALID_UNTIL FROM FR_SEALS WHERE EQUIPMENT_ID = :equipmentId AND STATUS = 'ACTIVE'/)
    expect(fake.calls[3].sql).toMatch(/INSERT INTO FR_SEALS/)
    expect(fake.calls[3].binds).toMatchObject({ id: 'seal-1', equipmentId: 'eq-1', reviewerDecisionId: 'dec-1', issuedBy: 'clerk-1' })
    expect(fake.calls[4].sql).toMatch(/INSERT INTO FR_QR_TOKENS/)
    expect(fake.calls[5].sql).toMatch(/UPDATE FR_EQUIPMENT SET STATUS = 'APPROVED_SEAL', CURRENT_SEAL_ID = :sealId/)
  })

  it('issueSeal é no-op idempotente quando já existe selo ACTIVE (rawToken vazio)', async () => {
    const fake = fakeConnection([
      { rows: [{ EQUIPMENT_ID: 'eq-1', OCCURRED_AT: new Date('2026-08-27T12:00:00Z') }] },
      { rows: [{ ID: 'snap-1' }] },
      { rows: [{ ID: 'seal-existente', STATUS: 'ACTIVE', VALID_UNTIL: new Date('2027-08-27T12:00:00Z') }] },
    ])
    const store = new OracleAppStore(async () => fake.connection)

    const result = await store.withTransaction((tx) =>
      store.issueSeal(tx, { id: 'seal-2', inspectionId: 'insp-1', reviewerDecisionId: 'dec-1', issuedByClerkId: 'clerk-1' }),
    )

    expect(result).toEqual({ sealId: 'seal-existente', status: 'ACTIVE', validUntil: new Date('2027-08-27T12:00:00Z'), rawToken: '' })
    expect(fake.calls).toHaveLength(3)
  })

  it('issueSeal grava SEAL_SIGNATURE (JSON→CLOB) quando um signer é injetado (D5 dev-mode)', async () => {
    const fake = fakeConnection([
      { rows: [{ EQUIPMENT_ID: 'eq-1', OCCURRED_AT: '2026-08-27T12:00:00.000Z' }] }, // vistoria
      { rows: [{ ID: 'snap-1' }] }, // snapshot
      { rows: [] }, // nenhum selo ativo
      { rows: [] }, // INSERT FR_SEALS
      { rows: [] }, // INSERT FR_QR_TOKENS
      { rows: [] }, // UPDATE FR_EQUIPMENT
    ])
    const signer = {
      enabled: true,
      sign: (_hex: string) => ({ alg: 'Ed25519' as const, sig: 'c2lnYXR1cmE=', keyId: 'kid-1' }),
      publicJwk: () => null,
    }
    const store = new OracleAppStore(async () => fake.connection, signer)

    await store.withTransaction((tx) =>
      store.issueSeal(tx, { id: 'seal-3', inspectionId: 'insp-1', reviewerDecisionId: 'dec-1', issuedByClerkId: 'clerk-1' }),
    )

    const insertSeals = fake.calls[3] as { sql: string; binds?: Record<string, { val?: string; type?: unknown } | null> }
    const sealBind = insertSeals.binds?.sealSignature
    expect(insertSeals.sql).toMatch(/INSERT INTO FR_SEALS/)
    expect(sealBind).not.toBeNull()
    expect(sealBind?.val).toContain('Ed25519')
    expect(sealBind?.val).toContain('c2lnYXR1cmE=')
    expect(sealBind?.type).toBeTruthy() // CLOB
  })

  it('createAssignment insere em FR_SOMPO_ASSIGNMENTS', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    await store.withTransaction(async (tx) => {
      await store.createAssignment(tx, {
        id: 'as-1',
        sompoOrgId: 'org-sompo',
        reviewerUserId: 'rev-1',
        scopeType: 'FARM',
        farmId: 'farm-1',
        status: 'ACTIVE',
        assignedBy: 'admin-1',
      })
    })

    const { sql, binds } = fake.calls[0]
    expect(sql).toMatch(/INSERT INTO FR_SOMPO_ASSIGNMENTS/)
    expect(binds).toMatchObject({ id: 'as-1', sompoOrgId: 'org-sompo', scopeType: 'FARM', farmId: 'farm-1' })
  })

  it('expireSeal transiciona ACTIVE → EXPIRED + QR + espelho (job dev)', async () => {
    const fake = fakeConnection([
      { rows: [{ ID: 'seal-1', EQUIPMENT_ID: 'eq-1' }] }, // SELECT ACTIVE
      { rowsAffected: 1 }, // UPDATE FR_SEALS
      { rowsAffected: 1 }, // UPDATE FR_QR_TOKENS
      { rowsAffected: 1 }, // UPDATE FR_EQUIPMENT
    ])
    const store = new OracleAppStore(async () => fake.connection)

    const applied = await store.withTransaction((tx) => store.expireSeal(tx, { id: 'seal-1', at: new Date('2026-08-27T12:00:00Z') }))

    expect(applied).toBe(true)
    expect(fake.calls[0].sql).toMatch(/SELECT ID, EQUIPMENT_ID FROM FR_SEALS WHERE ID = :id AND STATUS = 'ACTIVE'/)
    expect(fake.calls[1].sql).toMatch(/SET STATUS = 'EXPIRED', REVOKED_AT = :at, REVOKED_BY = 'SYSTEM'/)
    expect(fake.calls[1].binds).toMatchObject({ id: 'seal-1', at: expect.anything() })
  })

  it('expireSeal é no-op para selo não-ACTIVE', async () => {
    const fake = fakeConnection([{ rows: [] }])
    const store = new OracleAppStore(async () => fake.connection)

    const applied = await store.withTransaction((tx) => store.expireSeal(tx, { id: 'seal-x', at: new Date() }))

    expect(applied).toBe(false)
    expect(fake.calls).toHaveLength(1)
  })
})

describe('OracleAppReader — paridade de leitura (S9/F2)', () => {
  it('getEvidenceByUploadId consulta por UPLOAD_ID', async () => {
    const fake = fakeConnection([
      {
        rows: [
          {
            ID: 'ev-1', INSPECTION_ID: null, UPLOAD_ID: 'up-1', SLOT: 'FRONT_VIEW', CONTENT_TYPE: 'image/jpeg',
            SIZE_BYTES: 1024, SHA256: 'a'.repeat(64), PHASH: 'mock-phash-1', EXIF_DECLARED: null,
            DECLARED_QUALITY: 'GOOD', STATUS: 'DONE', ANALYSIS_ATTEMPTS: 1, ANALYZED_AT: new Date('2026-08-27T12:00:00Z'),
            CREATED_AT: new Date('2026-08-27T12:00:00Z'),
          },
        ],
      },
    ])
    const reader = new OracleAppReader(async () => fake.connection)
    const result = await reader.getEvidenceByUploadId('up-1')
    expect(fake.calls[0].sql).toMatch(/FROM FR_EVIDENCE_ASSETS WHERE UPLOAD_ID = :uploadId/)
    expect(result?.id).toBe('ev-1')
  })

  it('countEvidenceByStatus usa um GROUP BY e mapeia queued/failed/done (S-C)', async () => {
    const fake = fakeConnection([
      {
        rows: [
          { STATUS: 'QUEUED', CNT: 3 },
          { STATUS: 'FAILED', CNT: 2 },
          { STATUS: 'DONE', CNT: 10 },
          { STATUS: 'ANALYZING', CNT: 1 },
        ],
      },
    ])
    const reader = new OracleAppReader(async () => fake.connection)

    const counts = await reader.countEvidenceByStatus()

    expect(fake.calls[0].sql).toMatch(/SELECT STATUS, COUNT\(\*\) AS CNT FROM FR_EVIDENCE_ASSETS GROUP BY STATUS/)
    expect(counts).toEqual({ queued: 3, failed: 2, done: 10 })
  })

  it('getIdempotencyRecord lê registro COMPLETED com response_body desserializado', async () => {
    const fake = fakeConnection([{ rows: [{ KEY_HASH: 'hash', REQUEST_HASH: 'req', STATUS: 'COMPLETED', RESPONSE_STATUS: 201, RESPONSE_BODY: '{"uploadId":"up-1"}' }] }])
    const reader = new OracleAppReader(async () => fake.connection)
    const record = await reader.getIdempotencyRecord('hash', 'evidence.sign-upload')
    expect(record).toEqual({ status: 'COMPLETED', requestHash: 'req', responseStatus: 201, responseBody: { uploadId: 'up-1' } })
  })
})

describe('isOracleUniqueViolation', () => {
  it('reconhece ORA-00001 e errorNum=1', () => {
    expect(isOracleUniqueViolation(uniqueViolation())).toBe(true)
    expect(isOracleUniqueViolation(new Error('ORA-00001: unique constraint violated'))).toBe(true)
    expect(isOracleUniqueViolation(new Error('ORA-00060: deadlock'))).toBe(false)
    expect(isOracleUniqueViolation(new Error('outro erro'))).toBe(false)
  })
})
