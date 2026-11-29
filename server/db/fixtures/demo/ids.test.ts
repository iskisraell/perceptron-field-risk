import { describe, expect, it } from 'vitest'

import { sha256Hex } from './ids'

describe('fixture hash helpers', () => {
  it('hashes text and binary bytes without decoding image data as UTF-8', () => {
    const bytes = Uint8Array.from([0xff, 0x00, 0x80, 0x41])

    expect(sha256Hex(bytes)).toBe('b600fe4ff8c3ad2b50a235b441ddac056313063262356f1a008f4757b1d5f638')
    expect(sha256Hex('fixture')).toBe('f16d05ec6b29248d2c61adb1e9263f78e4f7bace1b955014a2d17872cfe4064d')
  })
})
