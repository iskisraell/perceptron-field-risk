/**
 * validation.test.ts — schemas S16 de gestão de clientes/orgs (validation.ts).
 *
 * Cobertura unitária dos schemas novos (GH #17, critério de aceite 4):
 * - adminAddMemberSchema: userId OU email (o XOR exato é validado no handler);
 * - adminUpdateMemberSchema: role e/ou status opcionais;
 * - adminOrgsListQuerySchema / adminUsersQuerySchema: paginação + filtros;
 * - enums de membership (role/status).
 *
 * Os 5 endpoints REST são verificados por fumaça manual no console
 * (DATA_ADMIN_DEMO) enquanto não existe harness de integração com banco.
 */
import { describe, expect, it } from 'vitest'

import {
  adminAddMemberSchema,
  adminOrgsListQuerySchema,
  adminSealsListQuerySchema,
  adminUpdateMemberSchema,
  adminUsersQuerySchema,
  membershipRoleSchema,
  membershipStatusSchema,
  sealRevokeSchema,
} from './validation'

const UUID_OK = '0198a7b5-c1d2-7e3f-89ab-cdef01234567'

describe('membershipRoleSchema / membershipStatusSchema (S16)', () => {
  it('aceita as roles do contrato e rejeita desconhecidas', () => {
    expect(membershipRoleSchema.safeParse('OWNER').success).toBe(true)
    expect(membershipRoleSchema.safeParse('ADMIN').success).toBe(true)
    expect(membershipRoleSchema.safeParse('MEMBER').success).toBe(true)
    expect(membershipRoleSchema.safeParse('VIEWER').success).toBe(true)
    expect(membershipRoleSchema.safeParse('SOMPO_REVIEWER').success).toBe(false)
    expect(membershipStatusSchema.safeParse('ACTIVE').success).toBe(true)
    expect(membershipStatusSchema.safeParse('INVITED').success).toBe(true)
    expect(membershipStatusSchema.safeParse('REMOVED').success).toBe(true)
    expect(membershipStatusSchema.safeParse('ARCHIVED').success).toBe(false)
  })
})

describe('adminAddMemberSchema — identificador opcional no schema, XOR no handler (S16)', () => {
  it('aceita userId sozinho', () => {
    const result = adminAddMemberSchema.safeParse({ userId: UUID_OK })
    expect(result.success).toBe(true)
  })

  it('aplica default MEMBER quando role ausente', () => {
    const result = adminAddMemberSchema.safeParse({ email: 'operador@fazenda.com.br' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.role).toBe('MEMBER')
  })

  it('corpo vazio passa no schema — "userId ou email é obrigatório" é VALIDATION_ERROR do handler', () => {
    // Campos opcionais por design: o handler devolve mensagem clara quando nenhum
    // identificador vem (api-contract §4), sem duplicar regra no schema.
    expect(adminAddMemberSchema.safeParse({}).success).toBe(true)
    expect(adminAddMemberSchema.safeParse({ role: 'OWNER' }).success).toBe(true)
  })

  it('aceita userId + email no schema — o XOR exato é validado no handler (400 claro)', () => {
    const result = adminAddMemberSchema.safeParse({ userId: UUID_OK, email: 'a@b.c' })
    expect(result.success).toBe(true)
  })

  it('rejeita userId malformado e role desconhecida', () => {
    expect(adminAddMemberSchema.safeParse({ userId: 'nao-e-uuid' }).success).toBe(false)
    expect(
      adminAddMemberSchema.safeParse({ userId: UUID_OK, role: 'SUPERUSER' }).success,
    ).toBe(false)
  })
})

describe('adminUpdateMemberSchema — role e/ou status opcionais (S16)', () => {
  it('aceita role sozinha, status sozinho ou ambos', () => {
    expect(adminUpdateMemberSchema.safeParse({ role: 'ADMIN' }).success).toBe(true)
    expect(adminUpdateMemberSchema.safeParse({ status: 'REMOVED' }).success).toBe(true)
    expect(adminUpdateMemberSchema.safeParse({ role: 'VIEWER', status: 'ACTIVE' }).success).toBe(true)
  })

  it('corpo vazio passa no schema — "nada para atualizar" é erro do handler; chave estranha rejeitada (strict)', () => {
    expect(adminUpdateMemberSchema.safeParse({}).success).toBe(true)
    expect(adminUpdateMemberSchema.safeParse({ extraKey: 'x' }).success).toBe(false)
  })
})

describe('adminOrgsListQuerySchema — paginação + filtro por tipo (S16)', () => {
  it('aplica defaults de paginação (1/20)', () => {
    const result = adminOrgsListQuerySchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.pageSize).toBe(20)
    }
  })

  it('coerce página/tamanho em número e valida tipo de org', () => {
    const ok = adminOrgsListQuerySchema.safeParse({ page: '2', pageSize: '50', type: 'FARM' })
    expect(ok.success).toBe(true)
    expect(adminOrgsListQuerySchema.safeParse({ type: 'SEGURADORA' }).success).toBe(false)
  })
})

describe('adminUsersQuerySchema — paginação + busca q (S16)', () => {
  it('aceita q vazio/ausente e aplica defaults', () => {
    const result = adminUsersQuerySchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.q).toBeUndefined()
    }
  })

  it('aceita termo de busca e rejeita pageSize > 100', () => {
    expect(adminUsersQuerySchema.safeParse({ q: 'israel' }).success).toBe(true)
    expect(adminUsersQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false)
  })
})

describe('sealRevokeSchema — Fase 2 (api-contract §10.4)', () => {
  it('exige reason não-vazio', () => {
    expect(sealRevokeSchema.safeParse({ reason: 'Falha crítica constatada em reavaliação' }).success).toBe(true)
    expect(sealRevokeSchema.safeParse({ reason: '' }).success).toBe(false)
    expect(sealRevokeSchema.safeParse({}).success).toBe(false)
  })

  it('rejeita chaves extras (strict) e revokedBy no body', () => {
    expect(sealRevokeSchema.safeParse({ reason: 'x', revokedBy: 'user_123' }).success).toBe(false)
    expect(sealRevokeSchema.safeParse({ reason: 'x', status: 'REVOKED' }).success).toBe(false)
  })
})

describe('adminSealsListQuerySchema — listagem de selos p/ console (Fase 2)', () => {
  it('aplica defaults de paginação e aceita filtro por status', () => {
    const ok = adminSealsListQuerySchema.safeParse({ status: 'ACTIVE' })
    expect(ok.success).toBe(true)
    if (ok.success) {
      expect(ok.data.page).toBe(1)
      expect(ok.data.pageSize).toBe(20)
      expect(ok.data.status).toBe('ACTIVE')
    }
  })

  it('rejeita status desconhecido', () => {
    expect(adminSealsListQuerySchema.safeParse({ status: 'ON_HOLD' }).success).toBe(false)
  })
})
