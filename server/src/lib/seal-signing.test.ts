/**
 * seal-signing.test.ts — assinatura Ed25519 do selo (D5, dev-mode por env).
 * Não depende de banco nem de Oracle: chaves geradas em memória.
 */

import { describe, expect, it } from 'vitest'
import { createPrivateKey } from 'node:crypto'
import { createSealSigner, generateDevEd25519, verifySealSignature } from './seal-signing'

describe('seal-signing (D5 dev-mode)', () => {
  it('sem chave: sign retorna null e publicJwk é null (comportamento pré-D5)', () => {
    const signer = createSealSigner(null)
    expect(signer.enabled).toBe(false)
    expect(signer.sign('a'.repeat(64))).toBeNull()
    expect(signer.publicJwk()).toBeNull()
  })

  it('assina e verifica roundtrip; payload alterado é rejeitado', () => {
    const { privatePem, publicJwk } = generateDevEd25519()
    const signer = createSealSigner(privatePem)
    expect(signer.enabled).toBe(true)

    const payload = 'cafebabe'.repeat(8) // 32 bytes hex
    const sig = signer.sign(payload)
    expect(sig).not.toBeNull()
    expect(sig!.alg).toBe('Ed25519')
    expect(sig!.sig.length).toBeGreaterThan(40)
    expect(sig!.keyId.length).toBeGreaterThan(10)

    expect(verifySealSignature(publicJwk, payload, sig!.sig)).toBe(true)
    // Tamper: outro payload (mesmo tamanho) e assinatura corrompida.
    expect(verifySealSignature(publicJwk, 'deadbeef'.repeat(8), sig!.sig)).toBe(false)
    expect(verifySealSignature(publicJwk, payload, sig!.sig.split('').reverse().join(''))).toBe(false)
  })

  it('mesma chave → mesma assinatura e mesmo JWK (determinismo do Ed25519)', () => {
    const { privatePem } = generateDevEd25519()
    const a = createSealSigner(privatePem)
    const b = createSealSigner(privatePem)
    const sigA = a.sign('abcdef')
    const sigB = b.sign('abcdef')
    expect(sigA!.sig).toBe(sigB!.sig)
    expect(sigA!.keyId).toBe(sigB!.keyId)
    expect(a.publicJwk()!.kty).toBe('OKP')
    expect(a.publicJwk()!.crv).toBe('Ed25519')
  })

  it('JWK público verifica assinatura feita pela chave privada correspondente', () => {
    const { privatePem, publicJwk } = generateDevEd25519()
    const signer = createSealSigner(privatePem)
    const payload = 'facefeed'.repeat(6)
    const sig = signer.sign(payload)!
    expect(verifySealSignature(publicJwk, payload, sig.sig)).toBe(true)
  })

  it('aceita chave em base64 DER PKCS#8 de uma linha (formato recomendado no .env)', () => {
    const { privatePem, publicJwk } = generateDevEd25519()
    const der = createPrivateKey(privatePem).export({ type: 'pkcs8', format: 'der' }).toString('base64')
    const signer = createSealSigner(der)
    expect(signer.enabled).toBe(true)
    const payload = 'a1b2c3d4'.repeat(8)
    const sig = signer.sign(payload)
    expect(sig).not.toBeNull()
    expect(verifySealSignature(publicJwk, payload, sig!.sig)).toBe(true)
  })

  it('material de chave invalido desativa o signer em vez de lancar', () => {
    expect(createSealSigner('nao-e-uma-chave-valida').enabled).toBe(false)
  })
})
