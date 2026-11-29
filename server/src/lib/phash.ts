/**
 * phash.ts — hash perceptual REAL da evidência fotográfica (S5, anti-fraude em camadas).
 *
 * Substitui o antigo `mock-phash-<hash do uploadId>` (que não tinha relação com a imagem)
 * por um pHash calculado a partir dos BYTES da foto. O algoritmo é o pHash DCT canônico
 * (32x32 → DCT → 8x8 de baixa frequência → 64 bits) já embarcado no `jimp` — não
 * reimplementamos a DCT à mão. `jimp` v1 é JavaScript puro, sem binário nativo (ver
 * bloco DEPENDENCIA no relatório da S5b).
 *
 * Por que phash (e não sha256): sha256 prova integridade de cópia (byte a byte), mas não
 * detecta a MESMA foto reusada após reencode/resize. O phash é perceptual — duas cópias
 * visualmente iguais caem a uma distância de Hamming próxima de zero, mesmo com bytes
 * diferentes. Espaço de busca: 64 bits de hash; a distância é o número de bits divergentes.
 *
 * Limiar de duplicata — `PHASH_DUPLICATE_THRESHOLD = 2`:
 * - alinha com o contrato do produto (docs/design/schema-sql.md:278 e docs/defog-synthesis.md:
 *   "phash (Hamming ≤ 2) = duplicada");
 * - é conservador de propósito: prefere não acusar (falso negativo) a acusar uma foto
 *   legítima (falso positivo). A duplicata NUNCA é decidida em silêncio — ela vira o fato
 *   binário `PHASH_DUPLICATE`, que força revisão humana (o guardião nunca altera o score).
 * - é parâmetro (`threshold`) para permitir calibrar sem mexer no algoritmo.
 *
 * `detectPhashDuplicate` devolve o MESMO tipo `GuardianBinaryFact` que o guardião já aceita
 * (`server/src/motor/guardian.ts`), para não inventar um canal novo de fato binário.
 */

import { Jimp } from 'jimp'

import type { GuardianBinaryFact } from '../motor/guardian'

/** Base do hash armazenado: 16 = hexadecimal (64 bits → 16 dígitos). */
const PHASH_BASE = 16

/** Número de bits do pHash do jimp (DCT 8x8 de baixa frequência). */
export const PHASH_BITS = 64

/**
 * Distância de Hamming máxima que ainda caracteriza a MESMA foto reusada.
 * Documentado em docs/design/schema-sql.md:278 ("Hamming ≤ 2 = duplicada").
 */
export const PHASH_DUPLICATE_THRESHOLD = 2

/** Evidência candidata à comparação (o que o pipeline já tem em mãos). */
export interface PhashCandidate {
  id: string
  phash: string
}

/**
 * Calcula o pHash perceptual (hex de 16 dígitos = 64 bits) a partir dos BYTES da imagem.
 *
 * Retorna `null` quando os bytes estão vazios ou o formato não é decodificável pelo
 * decoder puro-JS (`jimp` cobre JPEG/PNG/BMP/TIFF/GIF; WebP/HEIC não estão incluídos).
 * O chamador decide o que fazer com a ausência — a S5b NÃO fabrica um hash falso.
 */
export async function computePhash(bytes: Buffer): Promise<string | null> {
  if (!bytes || bytes.length === 0) return null
  try {
    const image = await Jimp.read(Buffer.from(bytes))
    return image.hash(PHASH_BASE)
  } catch {
    return null
  }
}

/**
 * Distância de Hamming entre dois pHash hexadecimais do mesmo comprimento.
 * Compara nibble a nibble com `popcount` do XOR — é a contagem exata de bits divergentes.
 * Retorna `Number.MAX_SAFE_INTEGER` quando os hashes não são comparáveis (formato vazio,
 * não-hex ou comprimento diferente): um valor alto nunca é tratado como duplicata.
 */
export function hammingDistance(a: string, b: string): number {
  const left = hexToBytes(a)
  const right = hexToBytes(b)
  if (left === null || right === null || left.length !== right.length) {
    return Number.MAX_SAFE_INTEGER
  }
  let distance = 0
  for (let i = 0; i < left.length; i += 1) {
    let diff = left[i]! ^ right[i]!
    while (diff !== 0) {
      distance += diff & 1
      diff >>= 1
    }
  }
  return distance
}

/**
 * Detecta duplicata perceptual do candidato contra as evidências do MESMO escopo.
 * Devolve o fato binário `PHASH_DUPLICATE` (tipo aceito pelo guardião) na primeira
 * evidência abaixo do limiar, ou `null` quando nenhuma está próxima o bastante.
 */
export function detectPhashDuplicate(
  candidatePhash: string,
  existing: readonly PhashCandidate[],
  options: { excludeId?: string; threshold?: number } = {},
): GuardianBinaryFact | null {
  const threshold = options.threshold ?? PHASH_DUPLICATE_THRESHOLD
  for (const item of existing) {
    if (options.excludeId !== undefined && item.id === options.excludeId) continue
    if (!item.phash) continue
    const distance = hammingDistance(candidatePhash, item.phash)
    if (distance <= threshold) {
      return {
        type: 'PHASH_DUPLICATE',
        detail: `phash Hamming=${distance} <= ${threshold} em relação à evidência ${item.id}`,
      }
    }
  }
  return null
}

/** Converte uma string hex de comprimento par em bytes; `null` se inválida. */
function hexToBytes(hex: string): Uint8Array | null {
  const clean = hex.trim().toLowerCase()
  if (clean.length === 0 || clean.length % 2 !== 0 || !/^[0-9a-f]+$/.test(clean)) return null
  const bytes = new Uint8Array(clean.length / 2)
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}
