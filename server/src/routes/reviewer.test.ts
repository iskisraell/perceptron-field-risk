import { describe, expect, it } from 'vitest'

import { normalizeReviewerComments } from './reviewer'

describe('normalizeReviewerComments', () => {
  it('persiste um comentário não vazio quando a aprovação não tem observações', () => {
    expect(normalizeReviewerComments('APPROVED_SEAL')).toBe('Aprovação sem observações.')
  })
})
