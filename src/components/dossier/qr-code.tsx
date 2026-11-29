/**
 * qr-code.tsx — QR do Dossiê de Saúde público (D4).
 *
 * SVG via `qrcode.react` (sem canvas/blob). Fundo branco fixo para legibilidade
 * de scanner; fg usa a tinta do tema. Acessível pela legenda ao lado no card.
 */
import { QRCodeSVG } from 'qrcode.react'

export function DossierQrCode({ value, size = 96 }: { value: string; size?: number }) {
  return (
    <span aria-hidden="true" className="inline-flex overflow-hidden rounded-[14px] border border-line bg-white p-2">
      <QRCodeSVG value={value} size={size} bgColor="#ffffff" fgColor="#16181d" level="M" />
    </span>
  )
}
