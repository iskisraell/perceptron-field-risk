/**
 * phash.test.ts — prova do phash perceptual REAL (S5b).
 *
 * Fronteiras que o brief exige:
 * 1. mesma imagem (bytes idênticos) => distância de Hamming 0;
 * 2. imagem claramente diferente => acima do limiar;
 * 3. o phash NÃO deriva do uploadId — vem dos pixels (mesmos bytes => mesmo hash,
 *    bytes diferentes => hash diferente), e não existe mais `mock-phash-...`;
 * 4. bytes indecodificáveis => `null` (não fabricamos um hash falso);
 * 5. `detectPhashDuplicate` emite o fato binário `PHASH_DUPLICATE` que o guardião aceita.
 *
 * As imagens de teste são geradas com `jimp` (mesma lib do decode real) para manter a
 * suíte hermética: sem rede, sem disco, sem `.dev-storage`.
 */

import { describe, expect, it } from 'vitest'
import { Jimp } from 'jimp'

import {
  computePhash,
  detectPhashDuplicate,
  hammingDistance,
  PHASH_DUPLICATE_THRESHOLD,
} from './phash'

const WIDTH = 64
const HEIGHT = 64

/** Imagem estruturada: metade esquerda de uma cor e metade direita da outra. */
async function makeVerticalSplit(leftWhite: boolean): Promise<Buffer> {
  const image = new Jimp({ width: WIDTH, height: HEIGHT, color: 0x000000ff })
  image.scan((x, _y, idx) => {
    const isLeft = x < WIDTH / 2
    const white = leftWhite ? isLeft : !isLeft
    const value = white ? 255 : 0
    image.bitmap.data[idx] = value
    image.bitmap.data[idx + 1] = value
    image.bitmap.data[idx + 2] = value
    image.bitmap.data[idx + 3] = 255
  })
  return image.getBuffer('image/png')
}

/** Xadrez grosseiro — outro padrão de frequência, claramente distinto das faixas. */
async function makeCheckerboard(): Promise<Buffer> {
  const image = new Jimp({ width: WIDTH, height: HEIGHT, color: 0x000000ff })
  image.scan((x, y, idx) => {
    const white = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0
    const value = white ? 255 : 0
    image.bitmap.data[idx] = value
    image.bitmap.data[idx + 1] = value
    image.bitmap.data[idx + 2] = value
    image.bitmap.data[idx + 3] = 255
  })
  return image.getBuffer('image/png')
}

describe('computePhash — hash perceptual real a partir dos bytes', () => {
  it('mesma imagem (bytes idênticos) => distância de Hamming 0', async () => {
    const bytes = await makeVerticalSplit(true)
    const a = await computePhash(bytes)
    const b = await computePhash(Buffer.from(bytes))
    expect(a).not.toBeNull()
    expect(a).toBe(b)
    expect(hammingDistance(a as string, b as string)).toBe(0)
  })

  it('imagem claramente diferente => distância acima do limiar', async () => {
    const split = await computePhash(await makeVerticalSplit(true))
    const checker = await computePhash(await makeCheckerboard())
    expect(split).not.toBeNull()
    expect(checker).not.toBeNull()
    expect(split).not.toBe(checker)
    const distance = hammingDistance(split as string, checker as string)
    expect(distance).toBeGreaterThan(PHASH_DUPLICATE_THRESHOLD)
  })

  it('o phash NÃO deriva do uploadId — é função dos pixels', async () => {
    const bytes = await makeVerticalSplit(true)
    const phash = await computePhash(bytes)

    // Formato do pHash DCT: 64 bits em hexadecimal, nunca o antigo mock do uploadId.
    expect(phash).toMatch(/^[0-9a-f]{16}$/)
    expect(phash).not.toContain('mock-phash')

    // Mesmos bytes => mesmo hash (determinístico e independente de qualquer id).
    expect(await computePhash(Buffer.from(bytes))).toBe(phash)

    // Pixels diferentes => hash diferente (prova de que a saída depende da imagem).
    const other = await computePhash(await makeVerticalSplit(false))
    expect(other).not.toBe(phash)
  })

  it('bytes indecodificáveis => null (não fabrica hash falso)', async () => {
    expect(await computePhash(Buffer.from('não é uma imagem'))).toBeNull()
    expect(await computePhash(Buffer.alloc(0))).toBeNull()
  })
})

describe('hammingDistance', () => {
  it('conta os bits divergentes entre dois hashes hex', () => {
    expect(hammingDistance('00', '00')).toBe(0)
    expect(hammingDistance('ff', '00')).toBe(8)
    expect(hammingDistance('0f', '00')).toBe(4)
    expect(hammingDistance('0000', '0001')).toBe(1)
  })

  it('hashes de comprimento diferente não são comparáveis (nunca duplicata)', () => {
    expect(hammingDistance('0000', '00')).toBe(Number.MAX_SAFE_INTEGER)
    expect(hammingDistance('00', 'zz')).toBe(Number.MAX_SAFE_INTEGER)
  })
})

describe('detectPhashDuplicate — fato binário aceito pelo guardião', () => {
  it('abaixo do limiar => emite PHASH_DUPLICATE com o id da evidência reincidente', () => {
    const fact = detectPhashDuplicate('0011223344556677', [
      { id: 'ev-1', phash: '0011223344556677' },
    ])
    expect(fact).not.toBeNull()
    expect(fact?.type).toBe('PHASH_DUPLICATE')
    expect(fact?.detail).toContain('ev-1')
    expect(fact?.detail).toContain('Hamming=0')
  })

  it('acima do limiar => nenhum fato (não acusa falso positivo)', () => {
    const fact = detectPhashDuplicate('0011223344556677', [
      { id: 'ev-2', phash: 'ffffffffffffffff' },
    ])
    expect(fact).toBeNull()
  })

  it('ignora a própria evidência (excludeId) e hashes ausentes', () => {
    expect(
      detectPhashDuplicate('0011223344556677', [{ id: 'self', phash: '0011223344556677' }], {
        excludeId: 'self',
      }),
    ).toBeNull()
    expect(detectPhashDuplicate('0011223344556677', [{ id: 'ev-3', phash: '' }])).toBeNull()
  })
})
