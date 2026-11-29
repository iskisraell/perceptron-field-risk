/**
 * image-integrity.test.ts — SHA-256 real + magic bytes (S6).
 */

import { describe, expect, it } from 'vitest'

import { matchesImageMagicBytes, sha256Hex } from './image-integrity'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0x00, 0x00, 0x00]), Buffer.from('WEBP')])
const HEIC = Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypheic')])

describe('sha256Hex', () => {
  it('devolve o SHA-256 hex minúsculo dos bytes', () => {
    expect(sha256Hex(Buffer.from('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

describe('matchesImageMagicBytes', () => {
  it('aceita cada formato no seu content-type', () => {
    expect(matchesImageMagicBytes(JPEG, 'image/jpeg')).toBe(true)
    expect(matchesImageMagicBytes(PNG, 'image/png')).toBe(true)
    expect(matchesImageMagicBytes(WEBP, 'image/webp')).toBe(true)
    expect(matchesImageMagicBytes(HEIC, 'image/heic')).toBe(true)
  })

  it('rejeita assinatura trocada', () => {
    expect(matchesImageMagicBytes(PNG, 'image/jpeg')).toBe(false)
    expect(matchesImageMagicBytes(JPEG, 'image/png')).toBe(false)
  })

  it('rejeita buffer curto ou lixo', () => {
    expect(matchesImageMagicBytes(Buffer.from([0xff]), 'image/jpeg')).toBe(false)
    expect(matchesImageMagicBytes(Buffer.from('não é imagem'), 'image/png')).toBe(false)
  })

  it('rejeita content-type fora da allowlist', () => {
    expect(matchesImageMagicBytes(JPEG, 'application/pdf')).toBe(false)
  })
})
