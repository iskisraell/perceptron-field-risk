import { useState } from 'react'
import type { Equipment } from '../../lib/api'
import { Icon } from '../ui/Icon'

export function EquipmentThumbnail({
  equipment,
  url,
  loading,
  className = '',
}: {
  equipment: Equipment
  url?: string | null
  loading?: boolean
  className?: string
}) {
  const label = `Vista lateral mais recente de ${equipment.make} ${equipment.model}`
  // Guarda a URL que falhou. Comparar com a prop atual reseta o erro
  // automaticamente quando um novo equipamento ocupa a mesma célula, sem
  // disparar um novo carregamento para a mesma URL já conhecida como quebrada.
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const failed = url != null && url !== '' && failedUrl === url

  return (
    <div className={`relative overflow-hidden rounded-[12px] bg-surface-subtle ${className}`}>
      {url && !failed ? (
        <img
          src={url}
          alt={label}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(url)}
          className="h-full w-full object-cover"
        />
      ) : failed || !loading ? (
        <div className="grid h-full w-full place-items-center text-ink-soft" role="img" aria-label="Foto lateral indisponível">
          <Icon name="photo_camera" className="text-[28px]" />
        </div>
      ) : (
        <div className="h-full w-full animate-pulse bg-line/35" role="img" aria-label="Carregando foto lateral" />
      )}
    </div>
  )
}
