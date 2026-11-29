/**
 * uuidv7.ts — gerador de UUIDv7 no device (browser-safe, sem dependências).
 *
 * UUIDv7: 48 bits de timestamp Unix (ms) + versão 7 + variante RFC 4122 + aleatório.
 * É a âncora de idempotência do wizard (`clientRequestId` imutável até o backend
 * aceitar a vistoria) e das chaves de retry de `sign-upload` (spec §1.1/§1.2).
 *
 * Nunca persiste dado pessoal — é só um identificador opaco gerado no device.
 */

/**
 * Gera um UUIDv7 válido (formato 8-4-4-4-12).
 * Fallback para `Math.random` apenas se `crypto.getRandomValues` não existir
 * (contextos não-seguros antigos — o servidor continua sendo o guardião).
 */
export function uuidv7(): string {
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }

  // 48 bits de timestamp Unix em big-endian (bytes 0..5).
  const ts = Date.now()
  bytes[0] = (ts / 2 ** 40) & 0xff
  bytes[1] = (ts / 2 ** 32) & 0xff
  bytes[2] = (ts / 2 ** 24) & 0xff
  bytes[3] = (ts / 2 ** 16) & 0xff
  bytes[4] = (ts / 2 ** 8) & 0xff
  bytes[5] = ts & 0xff

  // Versão 7 (bits 48..51).
  bytes[6] = ((bytes[6] & 0x0f) | 0x70) & 0xff
  // Variante 10 (bits 64..65).
  bytes[8] = ((bytes[8] & 0x3f) | 0x80) & 0xff

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
