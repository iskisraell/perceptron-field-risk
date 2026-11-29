/**
 * image-integrity.ts — guardião de fatos do confirm (S6).
 *
 * A confirmação de evidência NUNCA confia no que o cliente declara: recomputa o
 * SHA-256 dos BYTES reais e valida os magic bytes contra o content-type registrado
 * no sign-upload. Complementa o phash perceptual (S5b) e o allowance de MIME.
 */

import { createHash } from 'node:crypto'

/** SHA-256 (hex minúsculo) dos bytes reais do objeto. */
export function sha256Hex(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function startsWith(bytes: Buffer, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false
  return prefix.every((byte, index) => bytes[index] === byte)
}

/** Assinaturas de arquivo por content-type aceito na allowlist de evidência. */
export function matchesImageMagicBytes(bytes: Buffer, contentType: string): boolean {
  switch (contentType) {
    case 'image/jpeg':
      // JPEG: SOI + marcador (FF D8 FF).
      return startsWith(bytes, [0xff, 0xd8, 0xff])
    case 'image/png':
      // PNG: 89 50 4E 47 0D 0A 1A 0A.
      return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    case 'image/webp':
      // RIFF....WEBP.
      return (
        bytes.length >= 12 &&
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WEBP'
      )
    case 'image/heic':
      // ISO-BMFF: caixa 'ftyp' no offset 4.
      return bytes.length >= 8 && bytes.subarray(4, 8).toString('ascii') === 'ftyp'
    default:
      return false
  }
}
