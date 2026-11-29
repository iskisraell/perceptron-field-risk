/**
 * equipment-card.tsx — cartão de equipamento da frota.
 *
 * A mesma peça pode ser renderizada em grade ou em lista. O conteúdo segue
 * sendo o mesmo: identidade, status, perfil de saúde e selo vigente.
 */

import { Link } from 'react-router-dom'
import type { Classification, Equipment, EquipmentProfile } from '../../lib/api'
import { classificationLabel, formatDate } from '../../lib/format'
import { Chip, type ChipTone } from '../ui/Chip'
import { ScoreRing } from '../ui/ScoreRing'
import { EquipmentStatusBadge } from '../ui/StatusBadge'
import { TrendBadge } from '../ui/TrendBadge'
import { EquipmentThumbnail } from './equipment-thumbnail'

export type EquipmentCardView = 'grid' | 'list'

export interface EquipmentCardProps {
  equipment: Equipment
  /** Perfil do ativo (veredito). `null` = sem perfil gerado ou erro no fetch. */
  profile: EquipmentProfile | null
  profileLoading?: boolean
  latestThumbnailUrl?: string | null
  thumbnailLoading?: boolean
  view?: EquipmentCardView
}

/** Tom do Chip por classificação (escala visual do design system). */
const CLASSIFICATION_TONE: Record<Classification, ChipTone> = {
  BAIXO: 'green',
  MODERADO: 'amber',
  ALTO: 'red',
  CRITICO: 'red',
}

export function EquipmentCard({
  equipment,
  profile,
  profileLoading,
  latestThumbnailUrl,
  thumbnailLoading,
  view = 'grid',
}: EquipmentCardProps) {
  const hasActiveSeal = profile?.currentSeal?.status === 'ACTIVE'
  const metaParts = [
    equipment.fabricationYear ? String(equipment.fabricationYear) : null,
    equipment.totalOperatingHours != null ? `${equipment.totalOperatingHours} h` : null,
  ].filter((x): x is string => x != null)

  return (
    <Link
      to={`/equipment/${equipment.id}`}
      className={view === 'grid'
        ? 'flex flex-col overflow-hidden rounded-[15px] border border-line bg-surface shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-hover'
        : 'flex flex-col gap-4 rounded-[15px] border border-line bg-surface p-3.5 shadow-card transition-all duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-hover sm:flex-row sm:items-stretch'}
    >
      <EquipmentThumbnail
        equipment={equipment}
        url={latestThumbnailUrl}
        loading={thumbnailLoading}
        className={view === 'grid' ? 'aspect-[16/9] rounded-t-[14px]' : 'aspect-[16/9] w-full sm:aspect-[4/3] sm:w-[180px] sm:shrink-0'}
      />

      <div className={view === 'grid' ? 'flex flex-col gap-3.5 p-5' : 'flex min-w-0 flex-1 flex-col gap-3'}>
        <EquipmentIdentity equipment={equipment} meta={metaParts.join(' · ')} hasActiveSeal={hasActiveSeal} />

        {equipment.myInspectionCount > 0 && (
          <Chip tone="brand">
            {equipment.myInspectionCount} {equipment.myInspectionCount === 1 ? 'vistoria minha' : 'vistorias minhas'}
          </Chip>
        )}

        {view === 'grid' ? (
          <>
            <ProfileSummary profile={profile} profileLoading={profileLoading} size={84} />
            <SealSummary profile={profile} hasActiveSeal={hasActiveSeal} />
          </>
        ) : (
          <div className="mt-auto pt-1">
            <SealSummary profile={profile} hasActiveSeal={hasActiveSeal} />
          </div>
        )}
      </div>

      {view === 'list' && (
        <div className="flex items-center gap-4 border-t border-line pt-3 sm:w-[225px] sm:shrink-0 sm:border-l sm:border-t-0 sm:py-1 sm:pl-4">
          <ProfileSummary profile={profile} profileLoading={profileLoading} size={72} />
        </div>
      )}
    </Link>
  )
}

function EquipmentIdentity({
  equipment,
  meta,
  hasActiveSeal,
}: {
  equipment: Equipment
  meta: string
  hasActiveSeal: boolean
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-lg font-extrabold tracking-tight text-ink">
          {equipment.make} {equipment.model}
        </span>
        <span className="truncate text-[13px] text-ink-muted">
          {meta || 'Sem ano e horas registrados'}
        </span>
      </div>
      <EquipmentStatusBadge status={equipment.status} sealConfirmed={hasActiveSeal} />
    </div>
  )
}

function ProfileSummary({
  profile,
  profileLoading,
  size,
}: {
  profile: EquipmentProfile | null
  profileLoading?: boolean
  size: number
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3.5">
      {profile ? (
        <>
          <ScoreRing score={profile.assetScore} size={size} />
          <div className="flex flex-col items-start gap-2.5">
            <Chip tone={CLASSIFICATION_TONE[profile.assetClassification]}>
              {classificationLabel(profile.assetClassification)}
            </Chip>
            <TrendBadge trend={profile.trend} />
          </div>
        </>
      ) : profileLoading ? (
        <p className="m-0 text-[13.5px] text-ink-muted">Carregando perfil…</p>
      ) : (
        <p className="m-0 text-[13.5px] text-ink-muted">Perfil ainda não gerado (sem vistorias fechadas).</p>
      )}
    </div>
  )
}

function SealSummary({ profile, hasActiveSeal }: { profile: EquipmentProfile | null; hasActiveSeal: boolean }) {
  return (
    <div className="border-t border-line pt-2.5">
      {hasActiveSeal && profile?.currentSeal?.validUntil ? (
        <Chip tone="green">Selo ativo, válido até {formatDate(profile.currentSeal.validUntil)}</Chip>
      ) : hasActiveSeal ? (
        <Chip tone="green">Selo ativo</Chip>
      ) : (
        <Chip tone="neutral">Sem selo vigente</Chip>
      )}
    </div>
  )
}
