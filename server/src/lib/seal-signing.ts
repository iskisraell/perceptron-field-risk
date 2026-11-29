/**
 * seal-signing.ts — assinatura Ed25519 do selo (D5, dev-mode).
 *
 * A chave privada entra por ambiente (Secret Manager/KMS fica para F4):
 * - `SEAL_SIGNING_PRIVATE_KEY`: PEM PKCS#8 OU base64 do DER PKCS#8 (uma linha, amigável ao .env).
 * - `SEAL_SIGNING_KEY_ID` (opcional): rótulo da chave no JWKS.
 *
 * Sem a chave, tudo desativa com segurança: nenhuma assinatura é gravada e
 * `/api/public-key` responde `{ keys: [] }` (comportamento pré-D5).
 *
 * Payload canônico assinado: os bytes do `seal_hash` hex (sha256) já persistido
 * em `FR_SEALS.SEAL_HASH`. `sig` é base64url; `keyId` é thumbprint sha256 da SPKI.
 */

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign as ed25519Sign, verify as ed25519Verify } from 'node:crypto'
import type { KeyObject } from 'node:crypto'

/** JWK (perfil público) — no @types/node vive sob o namespace `webcrypto`, não no root. */
export type JsonWebKey = import('node:crypto').webcrypto.JsonWebKey & { kid?: string }

export const SEAL_SIGNING_ALG = 'Ed25519'
export const SEAL_SIGNING_PRIVATE_KEY_ENV = 'SEAL_SIGNING_PRIVATE_KEY'
export const SEAL_SIGNING_KEY_ID_ENV = 'SEAL_SIGNING_KEY_ID'

export interface SealSignatureBundle {
  alg: 'Ed25519'
  /** Assinatura base64url dos bytes do payload hex. */
  sig: string
  /** Thumbprint sha256 da chave pública (SPKI DER), base64url. */
  keyId: string
}

export interface SealSigner {
  readonly enabled: boolean
  /** Assina o payload hex (ex.: seal_hash). Retorna null quando desativado. */
  sign(payloadHex: string): SealSignatureBundle | null
  /** JWK pública da chave configurada; null quando desativado. */
  publicJwk(): JsonWebKey | null
}

function parseKeyMaterial(raw: string): KeyObject | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    if (trimmed.startsWith('-----BEGIN')) return createPrivateKey(trimmed)
    // DER PKCS#8 em base64 — uma linha, sem quebrar o .env.
    // Buffer puro e tratado como PEM pelo Node. DER exige o objeto com format/type.
    return createPrivateKey({ key: Buffer.from(trimmed, 'base64'), format: 'der', type: 'pkcs8' })
  } catch {
    return null
  }
}

function keyThumbprint(publicKey: KeyObject): string {
  return createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('base64url')
}

/** Cria um signer a partir de material de chave (PEM ou base64 DER). Sem material → desativado. */
export function createSealSigner(privateKeyMaterial?: string | null): SealSigner {
  const privateKey = privateKeyMaterial ? parseKeyMaterial(privateKeyMaterial) : null
  if (!privateKey) {
    return { enabled: false, sign: () => null, publicJwk: () => null }
  }
  const publicKey = createPublicKey(privateKey)
  return {
    enabled: true,
    sign(payloadHex) {
      const sig = ed25519Sign(null, Buffer.from(payloadHex, 'hex'), privateKey)
      return { alg: SEAL_SIGNING_ALG, sig: sig.toString('base64url'), keyId: keyThumbprint(publicKey) }
    },
    publicJwk() {
      return publicKey.export({ format: 'jwk' }) as JsonWebKey
    },
  }
}

let cachedSigner: SealSigner | null = null

/** Signer singleton lendo o ambiente (chamado pelo store e pela rota public-key). */
export function getSealSigner(): SealSigner {
  cachedSigner ??= createSealSigner(process.env[SEAL_SIGNING_PRIVATE_KEY_ENV] ?? null)
  return cachedSigner
}

/** JWKS para `/api/public-key` — `{ keys: [] }` quando a assinatura não está configurada. */
export function getPublicJwks(): { keys: JsonWebKey[] } {
  const signer = getSealSigner()
  const key = signer.publicJwk()
  if (!key) return { keys: [] }
  const kid = process.env[SEAL_SIGNING_KEY_ID_ENV] ?? undefined
  return { keys: [kid ? { ...key, kid } : key] }
}

/** Verifica uma assinatura contra a chave pública JWK (teste de adulteração). */
export function verifySealSignature(publicJwk: JsonWebKey, payloadHex: string, sigBase64Url: string): boolean {
  try {
    const publicKey = createPublicKey({ key: publicJwk, format: 'jwk' })
    return ed25519Verify(null, Buffer.from(payloadHex, 'hex'), publicKey, Buffer.from(sigBase64Url, 'base64url'))
  } catch {
    return false
  }
}

/** Gera um par Ed25519 (dev) e devolve { privatePem, publicJwk }. Útil para seed local e testes. */
export function generateDevEd25519(): { privatePem: string; publicJwk: JsonWebKey } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicJwk: publicKey.export({ format: 'jwk' }) as JsonWebKey,
  }
}
