/**
 * InspectionDetail.tsx — detalhe de uma vistoria, deep-linkable `/inspections/:id`.
 *
 * Acessível a RURAL_USER (dono) e SOMPO_REVIEWER (assignment). O modo deriva do papel
 * autenticado (best-effort S04): produtor consulta o espelho sem decisão, selo ou
 * mutação (stepper de 2 passos); revisor mantém o fluxo de decisão (3 passos com
 * DecisionPanel). A autorização real é do backend (`GET /api/inspections/:id` —
 * owner/assignment).
 *
 * Consome:
 * - GET /api/inspections/:id            → detalhe completo (fotos, checklist, análise).
 * - GET /api/evidence/:id/signed-url    → URL assinada de cada foto.
 * - GET /api/equipment/:id              → identidade do ativo (título em deep-link/refresh).
 * - POST /api/reviewer/decisions        → (modo revisor) decisão humana.
 */

import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useUser } from '@clerk/react'
import { apiClient, type Equipment } from '../lib/api'
import { ROLES } from '../lib/roles'
import { COMMON, INSPECTION_DETAIL, REVIEWER } from '../lib/copy'
import { Card } from '../components/ui/Card'
import { Button } from '../components/ui/Button'
import { ReviewWorkspace, type ReviewWorkspaceMode } from '../components/review/review-workspace'
import { inspectionTriggers } from '../components/review/triggers'
import { useInspectionDetail } from '../components/review/use-inspection-detail'

export function InspectionDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user } = useUser()
  const role = user?.publicMetadata?.role
  const mode: ReviewWorkspaceMode = role === ROLES.SOMPO_REVIEWER ? 'reviewer' : 'producer'
  const home = role === ROLES.SOMPO_REVIEWER ? '/reviewer' : '/fleet'

  const { inspection, evidenceUrls, loading, error, retry } = useInspectionDetail(id ?? null)
  const [equipment, setEquipment] = useState<Equipment | null>(null)
  const [step, setStep] = useState(0)

  // Identidade do ativo para deep-link/refresh (sem depender de state de navegação).
  // Opcional: sem ela o título do workspace cai para "Vistoria". Resetado quando a
  // inspeção alvo muda (evita título de um ativo anterior durante a troca).
  useEffect(() => {
    setEquipment(null)
    if (!inspection?.equipmentId) return
    let cancelled = false
    void apiClient.equipment
      .get(inspection.equipmentId)
      .then((eq) => {
        if (!cancelled) setEquipment(eq)
      })
      .catch(() => {
        // Sem identidade o espelho continua completo; só o rótulo é genérico.
      })
    return () => {
      cancelled = true
    }
  }, [inspection?.equipmentId])

  function handleClose() {
    if (window.history.length > 1) navigate(-1)
    else navigate(home)
  }

  function handleDecided() {
    navigate(home)
  }

  const triggers = inspection ? inspectionTriggers(inspection) : []
  const backLabel = mode === 'reviewer' ? REVIEWER.voltarAFila : COMMON.voltar

  return (
    <section className="mx-auto flex w-full max-w-[1080px] flex-col">
      {loading ? (
        <Card className="p-8 text-center text-sm text-ink-muted shadow-card">{REVIEWER.carregandoVistoria}</Card>
      ) : error ? (
        <Card className="flex flex-col items-center gap-3 p-8 text-center">
          <p className="m-0 text-[14.5px] text-ink-muted">{error}</p>
          <div className="flex flex-wrap justify-center gap-2.5">
            <Button variant="ghost" onClick={handleClose}>
              {COMMON.voltar}
            </Button>
            <Button variant="outline" onClick={retry}>
              {REVIEWER.tentarNovamente}
            </Button>
          </div>
        </Card>
      ) : inspection ? (
        <ReviewWorkspace
          mode={mode}
          item={null}
          equipment={equipment}
          inspection={inspection}
          evidenceUrls={evidenceUrls}
          triggers={triggers}
          step={step}
          onStepChange={setStep}
          onDecided={mode === 'reviewer' ? handleDecided : undefined}
          onClose={handleClose}
          backLabel={backLabel}
        />
      ) : (
        <Card className="p-8 text-center text-[14.5px] text-ink-muted">{INSPECTION_DETAIL.semVistoria}</Card>
      )}
    </section>
  )
}
