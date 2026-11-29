import { describe, expect, it } from 'vitest'

import { canViewInspectionInHistory, inspectionHistoryScope } from './inspection-history-scope'

const owner = 'user-owner'
const otherOperator = 'user-other'
const farm = 'farm-1'
const otherFarm = 'farm-2'
const row = { operatorId: owner, farmId: farm }

describe('inspection history scope', () => {
  it('allows a rural user to see their own inspection', () => {
    expect(canViewInspectionInHistory({ isAdmin: false, role: 'RURAL_USER', userId: owner, farmIds: [farm] }, row)).toBe(true)
  })

  it('blocks a rural user from another operator inspection even in the same farm', () => {
    expect(canViewInspectionInHistory({ isAdmin: false, role: 'RURAL_USER', userId: otherOperator, farmIds: [farm] }, row)).toBe(false)
  })

  it('uses least privilege when a rural user is not synchronized', () => {
    const ctx = { isAdmin: false, role: 'RURAL_USER' as const, userId: null, farmIds: [farm] }
    expect(inspectionHistoryScope(ctx)).toEqual({ kind: 'empty' })
    expect(canViewInspectionInHistory(ctx, row)).toBe(false)
  })

  it('allows a reviewer only inside the assigned farm scope', () => {
    const ctx = { isAdmin: false, role: 'SOMPO_REVIEWER' as const, userId: 'reviewer', farmIds: [farm] }
    expect(canViewInspectionInHistory(ctx, row)).toBe(true)
    expect(canViewInspectionInHistory(ctx, { ...row, farmId: otherFarm })).toBe(false)
  })

  it('allows the data admin tenant scope', () => {
    const ctx = { isAdmin: true, role: 'DATA_ADMIN_DEMO' as const, userId: 'admin', farmIds: [] }
    expect(canViewInspectionInHistory(ctx, { operatorId: otherOperator, farmId: otherFarm })).toBe(true)
  })
})
