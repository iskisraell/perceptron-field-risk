/**
 * routes/index.ts — monta todos os routers no app Express.
 *
 * Cada router declara os middlewares `authed(roles, handler)` (requireRole → resolveContext).
 * Rotas públicas (`/api/health`, `/api/public/*`, `/api/public-key`) não usam auth.
 */

import type { Router } from 'express'

import { evidenceRouter } from './evidence'
import { inspectionsRouter } from './inspections'
import { equipmentRouter } from './equipment'
import { farmsRouter } from './farms'
import { reviewerRouter } from './reviewer'
import { sealsRouter } from './seals'
import { adminRouter } from './admin'
import { dossierRouter } from './dossier'
import { webhooksRouter } from './webhooks'
import { analyticsRouter } from './analytics'
import { operationsRouter } from './operations'
import { alertsRouter } from './alerts'
import { contextRouter } from './context'
import { geofenceRouter } from './geofence'
import { valuationRouter } from './valuation'
import { onboardingRouter } from './onboarding'

export function mountRoutes(app: Router): void {
  app.use('/api/evidence', evidenceRouter)
  app.use('/api/inspections', inspectionsRouter)
  app.use('/api/equipment', equipmentRouter)
  app.use('/api/farms', farmsRouter)
  // Geofence da fazenda + avaliação de ponto (S7): /api/farms/:id/geofence, /api/farms/location-evaluations.
  app.use('/api/farms', geofenceRouter)
  // Operação de campo (Oracle First / ADR-0005): /api/operations + /api/operations/meter-readings.
  app.use('/api/operations', operationsRouter)
  // Inbox de alertas operacionais (S5): /api/alerts.
  app.use('/api/alerts', alertsRouter)
  // Contexto climático/hídrico (S6): /api/context/weather.
  app.use('/api/context', contextRouter)
  // Valorização FIPE (S8): /api/valuation.
  app.use('/api/valuation', valuationRouter)
  app.use('/api/reviewer', reviewerRouter)
  app.use('/api/seals', sealsRouter)
  app.use('/api/admin', adminRouter)
  // Onboarding autosserviço do produtor e fila de papéis (ADR-0006): /api/onboarding.
  app.use('/api/onboarding', onboardingRouter)
  // P0 analytics (calendário por período, resumo, evolução, vencimentos, portfólio).
  app.use('/api/analytics', analyticsRouter)
  // Público (sem auth): webhook do Clerk (assinatura Svix) + dossiê via QR + chave pública.
  app.use('/api/webhooks', webhooksRouter)
  app.use('/api', dossierRouter)
}
