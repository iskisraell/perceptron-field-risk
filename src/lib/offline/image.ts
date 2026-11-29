/**
 * image.ts — processamento de foto no device (spec UX §2.3).
 *
 * LGPD: o EXIF (localização/modelo de câmera/etc.) morre no device. A foto é
 * re-encodada para JPEG via canvas ANTES de qualquer upload, o que descarta
 * metadados originais. O sidecar separado (`gps`, `timestamp`, `serial`) vai no
 * `confirm`, nunca em EXIF.
 *
 * Também calcula o sha256 local (hex 64) e `sizeBytes` (enviados no confirm) e
 * aplica uma heurística local de qualidade (escura/borrada) — indicação visual
 * apenas, NUNCA um campo de contrato.
 */

export interface ProcessedImage {
  blob: Blob
  contentType: 'image/jpeg'
  sha256: string
  sizeBytes: number
  width: number
  height: number
  qualityHints: QualityHint[]
  capturedAt: string
}

export type QualityHint = 'DARK' | 'BLURRY'

export const QUALITY_HINT_LABEL: Record<QualityHint, string> = {
  DARK: 'Foto escura',
  BLURRY: 'Foto possivelmente desfocada',
}

export function qualityHintLabel(hint: QualityHint): string {
  return QUALITY_HINT_LABEL[hint]
}

/** Dimensão máxima do maior lado após o re-encode (controla tamanho do JPEG). */
const MAX_DIMENSION = 1600
const JPEG_QUALITY = 0.85

/**
 * Processa um arquivo de imagem selecionado: decodifica, re-encode para JPEG
 * (strip de EXIF), calcula sha256/sizeBytes e aplica a heurística de qualidade.
 */
export async function processImageFile(file: File): Promise<ProcessedImage> {
  const bitmap = await loadBitmap(file)
  const { width, height } = scaleDimensions(bitmap.width, bitmap.height, MAX_DIMENSION)

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D indisponível no dispositivo.')

  ctx.drawImage(bitmap, 0, 0, width, height)
  // `close()` existe só em ImageBitmap; no fallback via <img> não deve ser chamado.
  if (typeof (bitmap as ImageBitmap).close === 'function') (bitmap as ImageBitmap).close()

  const qualityHints = analyzeQuality(ctx, width, height)
  const blob = await canvasToJpeg(canvas, JPEG_QUALITY)
  const sha256 = await sha256Hex(blob)

  return {
    blob,
    contentType: 'image/jpeg',
    sha256,
    sizeBytes: blob.size,
    width,
    height,
    qualityHints,
    capturedAt: new Date().toISOString(),
  }
}

async function loadBitmap(file: File): Promise<ImageBitmap> {
  // `createImageBitmap` é o caminho preferido; fallback para <img> quando ausente.
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file)
  }
  return loadImageBitmapViaElement(file)
}

function loadImageBitmapViaElement(file: File): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img as unknown as ImageBitmap)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Não foi possível ler a imagem.'))
    }
    img.src = url
  })
}

function scaleDimensions(w: number, h: number, max: number): { width: number; height: number } {
  if (w <= max && h <= max) return { width: w, height: h }
  const ratio = Math.min(max / w, max / h)
  return { width: Math.round(w * ratio), height: Math.round(h * ratio) }
}

function canvasToJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Falha ao gerar o JPEG.'))),
      'image/jpeg',
      quality,
    )
  })
}

async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer()
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Heurística local de qualidade: analisa uma versão miniatura (48×48) do canvas.
 * - `DARK`: luminância média muito baixa (foto escura).
 * - `BLURRY`: densidade de bordas muito baixa (possível desfoque).
 * Limiares conservadores; o servidor/Gemini é quem avalia de verdade
 * (`evidence_flags.PHOTO_QUALITY_POOR_*`).
 */
function analyzeQuality(ctx: CanvasRenderingContext2D, width: number, height: number): QualityHint[] {
  const size = 48
  const small = document.createElement('canvas')
  small.width = size
  small.height = size
  const sctx = small.getContext('2d')
  if (!sctx) return []
  sctx.drawImage(ctx.canvas, 0, 0, width, height, 0, 0, size, size)

  let data: Uint8ClampedArray
  try {
    data = sctx.getImageData(0, 0, size, size).data
  } catch {
    return []
  }

  const lum: number[] = []
  let sum = 0
  for (let i = 0; i < data.length; i += 4) {
    const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
    lum.push(l)
    sum += l
  }
  const mean = sum / lum.length

  let edgeSum = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x
      const right = x < size - 1 ? lum[y * size + x + 1] : lum[idx]
      const down = y < size - 1 ? lum[(y + 1) * size + x] : lum[idx]
      edgeSum += Math.abs(lum[idx] - right) + Math.abs(lum[idx] - down)
    }
  }
  const edgeScore = edgeSum / (size * size)

  const hints: QualityHint[] = []
  if (mean < 45) hints.push('DARK')
  if (edgeScore < 1.8) hints.push('BLURRY')
  return hints
}
