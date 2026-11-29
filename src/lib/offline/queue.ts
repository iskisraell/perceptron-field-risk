/**
 * queue.ts — camada offline-first (IndexedDB) do wizard de vistoria.
 *
 * Stores (spec UX §1.1):
 * - `drafts`        → vistoria em andamento/resumível (sem blobs — as fotos vivem em `evidence`).
 * - `evidence`      → registro por slot (blob da foto + sha256 + uploadId + status local).
 * - `outbox`        → fila de jobs de sincronização (SIGN_UPLOAD → UPLOAD_PUT → CONFIRM → SUBMIT_INSPECTION).
 * - `catalog_cache` → cache de `GET /api/equipment` e `GET /api/farms` para operar offline.
 * - `settings`      → consentimento LGPD, `deviceId` persistido (sidecar, sem dado pessoal).
 *
 * Idempotência:
 * - `clientRequestId` (uuidv7) gerado no início do wizard e imutável até o backend aceitar.
 * - `signKey` (uuidv7) por slot, reusado em retries de `sign-upload` (header `Idempotency-Key`).
 *
 * Regra de contrato (ADR-0001/0002): esta camada NUNCA cria/envia campo de julgamento
 * de IA. Só evidência bruta. O status local é persistência de UX, não estado de API.
 */

import type {
  ContentType,
  Equipment,
  EvidenceSlot,
  EvidenceStatus,
  GpsPoint,
  OperationMode,
} from '../api'
import { uuidv7 } from './uuidv7'

// ---------------------------------------------------------------------------
// Nomes de store
// ---------------------------------------------------------------------------

export const STORE_DRAFTS = 'drafts'
export const STORE_EVIDENCE = 'evidence'
export const STORE_OUTBOX = 'outbox'
export const STORE_CATALOG = 'catalog_cache'
export const STORE_SETTINGS = 'settings'

const DB_NAME = 'sompo-field-risk'
const DB_VERSION = 1

let dbPromise: Promise<IDBDatabase> | null = null

export function initQueue(): Promise<IDBDatabase> {
  dbPromise ??= openDb()
  return dbPromise
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponível neste dispositivo.'))
      return
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'clientRequestId' })
      }
      if (!db.objectStoreNames.contains(STORE_EVIDENCE)) {
        db.createObjectStore(STORE_EVIDENCE, { keyPath: 'localId' })
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: 'id' })
      }
      if (!db.objectStoreNames.contains(STORE_CATALOG)) {
        db.createObjectStore(STORE_CATALOG, { keyPath: 'key' })
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'key' })
      }
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('Falha ao abrir IndexedDB.'))
  })
}

// ---------------------------------------------------------------------------
// Helpers IDB (wrapper próprio — sem dependência externa)
// ---------------------------------------------------------------------------

async function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  const db = await initQueue()
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key)
    req.onsuccess = () => resolve(req.result as T | undefined)
    req.onerror = () => reject(req.error)
  })
}

async function idbGetAll<T>(store: string): Promise<T[]> {
  const db = await initQueue()
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll()
    req.onsuccess = () => resolve(req.result as T[])
    req.onerror = () => reject(req.error)
  })
}

async function idbPut(store: string, value: unknown): Promise<void> {
  const db = await initQueue()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).put(value)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function idbDelete(store: string, key: string): Promise<void> {
  const db = await initQueue()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

// ---------------------------------------------------------------------------
// Tipos de domínio offline
// ---------------------------------------------------------------------------

/** Status local da evidência (spec §1.1) — espelha o progresso de sincronização por slot. */
export type LocalEvidenceStatus =
  | 'CAPTURED'
  | 'SIGNED'
  | 'UPLOADED'
  | 'CONFIRMED'
  | 'FAILED'
  | 'NEEDS_REVIEW'

/** Status do job no outbox (spec §1.2). */
export type OutboxStatus = 'PENDING' | 'SYNCING' | 'NEEDS_ATTENTION' | 'DONE' | 'FAILED'

/** Tipos de job do outbox (ordem de processamento por vistoria). */
export type OutboxJobType = 'SIGN_UPLOAD' | 'UPLOAD_PUT' | 'CONFIRM' | 'SUBMIT_INSPECTION'

/** Estado de sincronização do rascunho local. */
export type DraftSyncState = 'DRAFT' | 'COMPLETED' | 'SYNCED'

/** Foto processada no device (EXIF removido, JPEG re-encodado) — spec §2.3. */
export interface StoredPhoto {
  slot: EvidenceSlot
  blob: Blob
  contentType: ContentType
  sha256: string
  sizeBytes: number
  width: number
  height: number
  /** Heurística local de qualidade (DARK/BLURRY) — indicação visual, nunca campo de contrato. */
  qualityHints: string[]
  /** Timestamp da captura no device — usado no `sidecar.timestamp` do confirm. */
  capturedAt: string
}

/** Registro de evidência por slot (store `evidence`). */
export interface EvidenceRecord {
  localId: string
  clientRequestId: string
  slot: EvidenceSlot
  photo: StoredPhoto | null
  /** uuidv7 gerado no device para retry idempotente de `sign-upload` (Idempotency-Key). */
  signKey: string
  uploadId?: string
  s3Key?: string
  presignedUrl?: string
  presignedExpiresAt?: string
  /** `id` da evidência no servidor (retornado pelo `confirm`). */
  evidenceId?: string
  serverStatus?: EvidenceStatus
  localStatus: LocalEvidenceStatus
  updatedAt: string
}

/** Vistoria em andamento/resumível (store `drafts`). Não guarda blobs. */
export interface DraftInspection {
  clientRequestId: string
  /** Clerk user id no momento da captura — usado no `sidecar.userId` (não é dado pessoal extra). */
  userId: string
  equipment: Equipment | null
  operationMode: OperationMode
  gps: GpsPoint | null
  gpsWarning: 'IMPRECISE' | 'NO_SIGNAL' | null
  checklist: Record<string, boolean>
  lgpdConsent: boolean
  consentVersion: string
  /** C4: fixado no momento do submit do Passo 4 (timestamp local do device). */
  occurredAt?: string
  submittedAt?: string
  syncState: DraftSyncState
  createdAt: string
  updatedAt: string
}

/** Job da fila de sincronização (store `outbox`). */
export interface OutboxJob {
  id: string
  type: OutboxJobType
  clientRequestId: string
  slot?: EvidenceSlot
  status: OutboxStatus
  retries: number
  nextAttemptAt?: string
  lastError?: string
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// Drafts
// ---------------------------------------------------------------------------

export async function saveDraft(draft: DraftInspection): Promise<void> {
  await idbPut(STORE_DRAFTS, { ...draft, updatedAt: new Date().toISOString() })
}

export async function getDraft(clientRequestId: string): Promise<DraftInspection | null> {
  return (await idbGet<DraftInspection>(STORE_DRAFTS, clientRequestId)) ?? null
}

export async function listDrafts(): Promise<DraftInspection[]> {
  return idbGetAll<DraftInspection>(STORE_DRAFTS)
}

export async function deleteDraft(clientRequestId: string): Promise<void> {
  await idbDelete(STORE_DRAFTS, clientRequestId)
}

// ---------------------------------------------------------------------------
// Evidence (fotos por slot)
// ---------------------------------------------------------------------------

export async function saveEvidence(record: EvidenceRecord): Promise<void> {
  await idbPut(STORE_EVIDENCE, { ...record, updatedAt: new Date().toISOString() })
}

export async function getEvidence(localId: string): Promise<EvidenceRecord | null> {
  return (await idbGet<EvidenceRecord>(STORE_EVIDENCE, localId)) ?? null
}

export async function listEvidenceByDraft(clientRequestId: string): Promise<EvidenceRecord[]> {
  const all = await idbGetAll<EvidenceRecord>(STORE_EVIDENCE)
  return all.filter((e) => e.clientRequestId === clientRequestId)
}

export async function deleteEvidence(localId: string): Promise<void> {
  await idbDelete(STORE_EVIDENCE, localId)
}

// ---------------------------------------------------------------------------
// Outbox (fila de sincronização)
// ---------------------------------------------------------------------------

export async function enqueueJob(job: OutboxJob): Promise<void> {
  await idbPut(STORE_OUTBOX, job)
}

export async function getJob(id: string): Promise<OutboxJob | null> {
  return (await idbGet<OutboxJob>(STORE_OUTBOX, id)) ?? null
}

export async function updateJob(id: string, patch: Partial<OutboxJob>): Promise<void> {
  const existing = await getJob(id)
  if (!existing) return
  await idbPut(STORE_OUTBOX, { ...existing, ...patch, updatedAt: new Date().toISOString() })
}

export async function listJobs(): Promise<OutboxJob[]> {
  return idbGetAll<OutboxJob>(STORE_OUTBOX)
}

export async function listJobsByClientRequestId(clientRequestId: string): Promise<OutboxJob[]> {
  const all = await idbGetAll<OutboxJob>(STORE_OUTBOX)
  return all.filter((j) => j.clientRequestId === clientRequestId)
}

export async function deleteJob(id: string): Promise<void> {
  await idbDelete(STORE_OUTBOX, id)
}

// ---------------------------------------------------------------------------
// Settings (deviceId, consentimento, appId)
// ---------------------------------------------------------------------------

export interface SettingsEntry<T = unknown> {
  key: string
  value: T
}

export async function getSetting<T>(key: string): Promise<T | null> {
  const entry = await idbGet<SettingsEntry<T>>(STORE_SETTINGS, key)
  return entry?.value ?? null
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
  await idbPut(STORE_SETTINGS, { key, value })
}

/** `deviceId` persistido uma única vez (sidecar). Nunca contém dado pessoal. */
export async function getOrCreateDeviceId(): Promise<string> {
  const existing = await getSetting<string>('deviceId')
  if (existing) return existing
  const id = `d-${uuidv7()}`
  await setSetting('deviceId', id)
  return id
}

/** `appId` do sidecar (contrato — constante, não configuração). */
export const APP_ID = 'sompo-app'

// ---------------------------------------------------------------------------
// Catalog cache (equipment + farms + checklist) — operar offline nos passos 1/2
// ---------------------------------------------------------------------------

export interface CatalogCacheEntry<T = unknown> {
  key: string
  data: T
  fetchedAt: string
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  const entry = await idbGet<CatalogCacheEntry<T>>(STORE_CATALOG, key)
  return entry?.data ?? null
}

export async function cacheSet<T>(key: string, data: T): Promise<void> {
  await idbPut(STORE_CATALOG, { key, data, fetchedAt: new Date().toISOString() })
}

// ---------------------------------------------------------------------------
// Limpeza
// ---------------------------------------------------------------------------

/** Remove o rascunho, as evidências e os jobs de uma vistoria local. */
export async function discardDraft(clientRequestId: string): Promise<void> {
  const evidence = await listEvidenceByDraft(clientRequestId)
  for (const e of evidence) await deleteEvidence(e.localId)
  const jobs = await listJobsByClientRequestId(clientRequestId)
  for (const j of jobs) await deleteJob(j.id)
  await deleteDraft(clientRequestId)
}
