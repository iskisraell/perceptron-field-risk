/**
 * oracle-app-store.ts — writer Oracle do app (ADR-0005 / S1).
 *
 * Contraparte de escrita do `OracleAppReader`. Os métodos são transacionais:
 * recebem um `OracleTx` (do `withOracleTransaction`) e executam SQL Oracle-native
 * com binds nomeados, UTC, JSON→CLOB e mapeamento de erro. Nenhuma escrita toca
 * as tabelas legadas de telemetria — apenas `FR_*`.
 *
 * Escopo S1: usuário/membership, organização, fazenda, equipamento, vistoria base
 * (DRAFT→SUBMITTED + checklist + vínculo de evidências), auditoria e idempotência.
 */

import oracledb from 'oracledb'
import { createHash, randomBytes } from 'node:crypto'

import type {
  EquipmentStatus,
  GpsPoint,
  MembershipRole,
  MembershipStatus,
  MeterReadingSource,
  OperationEventType,
  OperationMode,
  OperationStatus,
  OrganizationStatus,
  OrganizationType,
  RequestableRole,
  Role,
  RoleRequestStatus,
  SealStatus,
} from '../types/contracts'
import { ApiErrors } from '../types/errors'
import { hashKey } from './crypto'
import {
  withOracleTransaction,
  getOracleAppConnection,
  type OracleTx,
  type OracleWriteConnectionFactory,
} from './oracle-transaction'
import { getSealSigner, type SealSigner } from './seal-signing'

/** Parâmetros de auditoria (FR_AUDIT_LOG) — tipo local (S9: audit.ts removido). */
export interface WriteAuditParams {
  entityType: string
  entityId: string
  actorId: string | null
  action: 'CREATE' | 'UPDATE' | 'DELETE' | 'STATUS_CHANGE' | 'DECISION' | 'SYNC' | 'VETO' | 'SEAL_ISSUE' | 'SEAL_REVOKE'
  before?: unknown
  after?: unknown
  requestId?: string
}

interface OracleRow {
  [key: string]: unknown
}

function cell(row: OracleRow, name: string): unknown {
  return row[name] ?? row[name.toUpperCase()] ?? row[name.toLowerCase()]
}

/** `:name0, :name1, ...` + binds — mesmo padrão do reader (escopo por lista). */
function bindList(prefix: string, values: string[]): { sql: string; binds: Record<string, unknown> } {
  const binds: Record<string, unknown> = {}
  const names = values.map((entry, index) => {
    const name = `${prefix}${index}`
    binds[name] = entry
    return `:${name}`
  })
  return { sql: names.join(', '), binds }
}

/** LOB/CLOB como STRING na leitura (evita precisar materializar o LOB no teste). */
function readOptions(): Record<string, unknown> {
  return {
    outFormat: oracledb.OUT_FORMAT_OBJECT,
    fetchInfo: {
      RESPONSE_BODY: { type: oracledb.STRING },
      BEFORE_JSON: { type: oracledb.STRING },
      AFTER_JSON: { type: oracledb.STRING },
      SIDECAR_JSON: { type: oracledb.STRING },
      CONTEXT_JSON: { type: oracledb.STRING },
      WINDOW: { type: oracledb.STRING },
      VERDICT_JSON: { type: oracledb.STRING },
    },
  }
}

export function isOracleUniqueViolation(err: unknown): boolean {
  const msg = String((err as { message?: unknown })?.message ?? '')
  const errorNum = (err as { errorNum?: unknown })?.errorNum
  // Restrito a ORA-00001: `/UNIQUE/i` genérico classificaria CHECK/trigger com "UNIQUE"
  // no nome como corrida e dispararia recursão sem fim.
  return errorNum === 1 || /ORA-00001/i.test(msg)
}

/**
 * Bind de instante UTC em coluna TIMESTAMP WITH TIME ZONE.
 *
 * Sem `DB_TYPE_TIMESTAMP_TZ`, o node-oracledb liga Date como TIMESTAMP sem fuso: a
 * sessão Oracle assume o TZ do processo e, na LEITURA, o driver thin descarta o
 * offset e interpreta o wall-clock como UTC — deslocando o instante quando a sessão
 * não é UTC (verificado no Oracle real: SESSIONTIMEZONE=-03:00). Com este bind, o
 * driver grava componentes UTC + offset +00:00 e a leitura volta correta.
 */
function tz(val: Date): { val: Date; type: typeof oracledb.DB_TYPE_TIMESTAMP_TZ } {
  return { val, type: oracledb.DB_TYPE_TIMESTAMP_TZ }
}

/**
 * Bind de JSON→CLOB. Sem `type: oracledb.CLOB`, o driver liga string como VARCHAR2
 * e payloads acima do limite (4000/32767 bytes) falham com ORA-01461. O migrate.ts
 * já usa esse bind tipado para as mesmas colunas (paridade de escrita).
 */
function clobJson(value: unknown): { val: string; type: typeof oracledb.CLOB } | null {
  if (value == null) return null
  return { val: typeof value === 'string' ? value : JSON.stringify(value), type: oracledb.CLOB }
}

/**
 * Coluna de timestamp de estado por (toStatus → fromStatus) na transição de operação.
 * Chaves/valores são constantes (whitelist) — nunca input do usuário, seguro interpolar.
 */
const OPERATION_STATE_COLUMN: Record<OperationStatus, Partial<Record<OperationStatus, string>>> = {
  START_PENDING: {},
  ACTIVE: { START_PENDING: 'STARTED_AT', PAUSED: 'RESUMED_AT' },
  PAUSED: { ACTIVE: 'PAUSED_AT' },
  FINISHED: { ACTIVE: 'FINISHED_AT', PAUSED: 'FINISHED_AT' },
  CANCELLED: { START_PENDING: 'CANCELLED_AT', ACTIVE: 'CANCELLED_AT', PAUSED: 'CANCELLED_AT' },
}

// ---------------------------------------------------------------------------
// Entidades de identidade / tenant
// ---------------------------------------------------------------------------

export interface UpsertUserParams {
  /** UUID interno do produto (nunca o clerk_id). */
  id: string
  clerkId: string
  email: string
  name: string
  role: Role
  active?: boolean
}

export interface AddMembershipParams {
  id: string
  organizationId: string
  userId: string
  role: MembershipRole
  status?: MembershipStatus
}

export interface CreateOrganizationParams {
  id: string
  type: OrganizationType
  name: string
  /** CNPJ opcional (ADR-0006): org FARM do produtor autosserviço nasce sem CNPJ. */
  cnpj: string | null
  clerkOrgId?: string | null
  status?: OrganizationStatus
}

export interface CreateRoleRequestParams {
  id: string
  userId: string
  clerkId: string
  requestedRole: RequestableRole
  note?: string | null
}

export interface DecideRoleRequestParams {
  id: string
  status: Exclude<RoleRequestStatus, 'PENDING'>
  /** `FR_USERS.ID` do admin que decidiu (ator autenticado). */
  decidedBy: string | null
  decisionNote?: string | null
  decidedAt?: Date
}

export interface CreateFarmParams {
  id: string
  organizationId: string
  name: string
  city?: string | null
  uf?: string | null
  region?: string | null
  cep?: string | null
  lat?: number | null
  lng?: number | null
  cropType?: string | null
}

export interface CreateEquipmentParams {
  id: string
  organizationId: string
  currentFarmId?: string | null
  name: string
  type: string
  make: string
  model: string
  serialNumber: string
  fabricationYear: number
  totalOperatingHours?: number | null
  operationModeDefault?: OperationMode | null
  status?: EquipmentStatus
}

export interface UpdateEquipmentIdentityParams {
  id: string
  name: string
  type: string
  make: string
  model: string
  serialNumber: string
  fabricationYear: number
  totalOperatingHours?: number | null
}

// ---------------------------------------------------------------------------
// Vistoria base (DRAFT→SUBMITTED + checklist + vínculo de evidências)
// ---------------------------------------------------------------------------

export interface InspectionChecklistItemWrite {
  itemCode: string
  passed: boolean
}

export interface CreateInspectionBaseParams {
  inspectionId: string
  equipmentId: string
  farmId: string
  operatorId: string
  clientRequestId: string
  operationMode: OperationMode
  occurredAt: Date
  gps?: GpsPoint | null
  sidecarJson: unknown
  contextJson?: unknown
  checklist: InspectionChecklistItemWrite[]
  evidenceAssetIds: string[]
}

// ---------------------------------------------------------------------------
// Operação de campo (S3/S4) — FR_OPERATIONS + FR_OPERATION_EVENTS + FR_METER_READINGS
// ---------------------------------------------------------------------------

export interface CreateOperationParams {
  id: string
  organizationId: string
  farmId: string
  equipmentId: string
  operatorId: string
  openingInspectionId?: string | null
  status?: OperationStatus
  /** Internal escape hatch for the atomic start command, which already owns the lock. */
  guardOpen?: boolean
}

export interface StartOperationParams {
  id: string
  organizationId: string
  farmId: string
  equipmentId: string
  operatorId: string
  openingInspectionId?: string | null
  startedAt: Date
  requestId?: string
}

export interface OpenOperationRow {
  id: string
  operatorId: string
  status: OperationStatus
}

export interface AppendOperationEventParams {
  operationId: string
  eventType: OperationEventType
  occurredAt: Date
  requestId?: string
}

export interface TransitionOperationParams {
  id: string
  fromStatus: OperationStatus
  toStatus: OperationStatus
  at: Date
}

export interface InsertMeterReadingParams {
  id: string
  equipmentId: string
  operationId?: string | null
  inspectionId?: string | null
  valueHours: number
  capturedAt: Date
  source: MeterReadingSource
  provenance?: string | null
  quality?: string | null
  operatorId?: string | null
  isEstimated: boolean
  idempotencyKey?: string | null
}

export interface FinalizeOperationParams {
  id: string
  finalMeterReading?: number | null
  finishedAt: Date
}

export interface RevokeSealOracleParams {
  sealId: string
  /** Identidade autenticada (Clerk `user_…`) — NUNCA do body. */
  revokedByClerkId: string
  /** Motivo OBRIGATÓRIO da revogação. */
  reason: string
  revokedAt?: Date
  requestId?: string
}

export interface RevokeSealOracleResult {
  sealId: string
  /** `true` = transição real ACTIVE → REVOKED aplicada; `false` = no-op (replay/EXPIRED). */
  applied: boolean
  status: SealStatus
}

export interface RotateQrTokenParams {
  /** ID da nova linha de token (`FR_QR_TOKENS.ID`). */
  id: string
  /** Selo vigente cujo QR está sendo rotacionado. */
  sealId: string
  /** SHA-256 hex do token cru — o token em claro NUNCA chega ao store. */
  tokenHash: string
  /** Expira junto com o selo (`FR_SEALS.VALID_UNTIL`); nulo quando o selo não tem validade. */
  expiresAt: Date | null
  /** Correlação para erros (404/409) levantados dentro da transação. */
  requestId?: string
  /** Instante da desativação do token anterior; default = agora. */
  revokedAt?: Date
}

export interface DossierAccessLogParams {
  sealId: string | null
  tokenHash: string
  ipHash: string
  userAgent?: string | null
  result: 'SERVED' | 'NOT_FOUND' | 'REVOKED' | 'EXPIRED'
}

// ---------------------------------------------------------------------------
// Idempotência (FR_IDEMPOTENCY_KEYS) — mesmo contrato do Postgres (§1.3)
// ---------------------------------------------------------------------------

export interface IdempotentWorkResult<R> {
  status: number
  body: R
}

export interface RunIdempotentOracleOptions<R> {
  resourceType: string
  /** Chave crua (header Idempotency-Key). */
  key: string
  requestHash: string
  /** O work é self-transactional (usa `withOracleTransaction` por conta própria). */
  work: () => Promise<IdempotentWorkResult<R>>
}

export interface RunIdempotentOracleResult<R> {
  status: number
  body: R
  /** true = replay de uma chave COMPLETED (no-op). */
  replay: boolean
}

// ---------------------------------------------------------------------------
// OracleAppStore
// ---------------------------------------------------------------------------

export class OracleAppStore {
  constructor(
    private readonly connectionFactory: OracleWriteConnectionFactory = getOracleAppConnection,
    private readonly signing: SealSigner = getSealSigner(),
  ) {}

  /** Executa `work` dentro de uma transação Oracle única (commit/rollback automáticos). */
  async withTransaction<T>(work: (tx: OracleTx) => Promise<T>): Promise<T> {
    return withOracleTransaction(this.connectionFactory, work)
  }

  // -- Identidade / tenant --------------------------------------------------

  async upsertUser(tx: OracleTx, params: UpsertUserParams): Promise<void> {
    await tx.execute(
      `MERGE INTO FR_USERS u
       USING (SELECT :id AS ID, :clerkId AS CLERK_ID, :email AS EMAIL, :name AS NAME, :role AS ROLE, :active AS ACTIVE FROM DUAL) s
       ON (u.CLERK_ID = s.CLERK_ID)
       WHEN MATCHED THEN UPDATE SET u.EMAIL = s.EMAIL, u.NAME = s.NAME, u.ROLE = s.ROLE, u.ACTIVE = s.ACTIVE
       WHEN NOT MATCHED THEN INSERT (ID, CLERK_ID, EMAIL, NAME, ROLE, ACTIVE)
         VALUES (s.ID, s.CLERK_ID, s.EMAIL, s.NAME, s.ROLE, s.ACTIVE)`,
      {
        id: params.id,
        clerkId: params.clerkId,
        // E-mail é opcional (instâncias Clerk sem identificador de e-mail): vazio vira
        // NULL para não colidir no UNIQUE entre usuários sem e-mail.
        email: params.email?.trim() ? params.email.trim() : null,
        name: params.name,
        role: params.role,
        active: params.active === false ? 0 : 1,
      },
    )
  }

  /** Desativa o usuário espelhado (webhook Clerk `user.deleted`) — autoridade é o Clerk. */
  async deactivateUser(tx: OracleTx, clerkId: string): Promise<void> {
    await tx.execute(`UPDATE FR_USERS SET ACTIVE = 0 WHERE CLERK_ID = :clerkId`, { clerkId })
  }

  async addMembership(tx: OracleTx, params: AddMembershipParams): Promise<void> {
    await tx.execute(
      `MERGE INTO FR_ORG_MEMBERSHIPS m
       USING (SELECT :id AS ID, :organizationId AS ORGANIZATION_ID, :userId AS USER_ID, :role AS ROLE, :status AS STATUS FROM DUAL) s
       ON (m.ORGANIZATION_ID = s.ORGANIZATION_ID AND m.USER_ID = s.USER_ID)
       WHEN MATCHED THEN UPDATE SET m.ROLE = s.ROLE, m.STATUS = s.STATUS
       WHEN NOT MATCHED THEN INSERT (ID, ORGANIZATION_ID, USER_ID, ROLE, STATUS)
         VALUES (s.ID, s.ORGANIZATION_ID, s.USER_ID, s.ROLE, s.STATUS)`,
      {
        id: params.id,
        organizationId: params.organizationId,
        userId: params.userId,
        role: params.role,
        status: params.status ?? 'ACTIVE',
      },
    )
  }

  async createOrganization(tx: OracleTx, params: CreateOrganizationParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_ORGANIZATIONS (ID, TYPE, NAME, CNPJ, CLERK_ORG_ID, STATUS)
       VALUES (:id, :type, :name, :cnpj, :clerkOrgId, :status)`,
      {
        id: params.id,
        type: params.type,
        name: params.name,
        cnpj: params.cnpj,
        clerkOrgId: params.clerkOrgId ?? null,
        status: params.status ?? 'ACTIVE',
      },
    )
  }

  async createFarm(tx: OracleTx, params: CreateFarmParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_FARMS (ID, ORGANIZATION_ID, NAME, CITY, UF, REGION, CEP, LAT, LNG, CROP_TYPE)
       VALUES (:id, :organizationId, :name, :city, :uf, :region, :cep, :lat, :lng, :cropType)`,
      {
        id: params.id,
        organizationId: params.organizationId,
        name: params.name,
        city: params.city ?? null,
        uf: params.uf ?? null,
        region: params.region ?? null,
        cep: params.cep ?? null,
        lat: params.lat ?? null,
        lng: params.lng ?? null,
        cropType: params.cropType ?? null,
      },
    )
  }

  async createEquipment(tx: OracleTx, params: CreateEquipmentParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_EQUIPMENT
         (ID, ORGANIZATION_ID, CURRENT_FARM_ID, NAME, TYPE, MAKE, MODEL, SERIAL_NUMBER,
          FABRICATION_YEAR, TOTAL_OPERATING_HOURS, OPERATION_MODE_DEFAULT, STATUS)
       VALUES
         (:id, :organizationId, :currentFarmId, :name, :type, :make, :model, :serialNumber,
          :fabricationYear, :totalOperatingHours, :operationModeDefault, :status)`,
      {
        id: params.id,
        organizationId: params.organizationId,
        currentFarmId: params.currentFarmId ?? null,
        name: params.name,
        type: params.type,
        make: params.make,
        model: params.model,
        serialNumber: params.serialNumber,
        fabricationYear: params.fabricationYear,
        totalOperatingHours: params.totalOperatingHours ?? null,
        operationModeDefault: params.operationModeDefault ?? 'CAMPO',
        status: params.status ?? 'NEEDS_INITIAL_INSPECTION',
      },
    )
  }

  /**
   * Corrige os dados de identificação de um ativo ainda sem vistoria. O guard no WHERE
   * (`STATUS = 'NEEDS_INITIAL_INSPECTION'`) fecha a corrida com uma vistoria que acabou de
   * entrar: depois dela, série/marca/modelo são prova de identidade e não mudam mais.
   * Retorna `false` quando nenhuma linha casou (ativo travado ou inexistente).
   */
  async updateEquipmentIdentity(tx: OracleTx, params: UpdateEquipmentIdentityParams): Promise<boolean> {
    const updated = await tx.execute(
      `UPDATE FR_EQUIPMENT
          SET NAME = :name, TYPE = :type, MAKE = :make, MODEL = :model, SERIAL_NUMBER = :serialNumber,
              FABRICATION_YEAR = :fabricationYear, TOTAL_OPERATING_HOURS = :totalOperatingHours,
              UPDATED_AT = SYSTIMESTAMP
        WHERE ID = :id AND STATUS = 'NEEDS_INITIAL_INSPECTION'`,
      {
        id: params.id,
        name: params.name,
        type: params.type,
        make: params.make,
        model: params.model,
        serialNumber: params.serialNumber,
        fabricationYear: params.fabricationYear,
        totalOperatingHours: params.totalOperatingHours ?? null,
      },
    )
    return (updated.rowsAffected ?? 0) > 0
  }

  // -- Vistoria base ----------------------------------------------------------

  /**
   * Insere a vistoria DRAFT, promove a SUBMITTED, grava o checklist e vincula as
   * evidências — tudo na MESMA transação (api-contract §9.1 / §11 passo 3–4).
   * `sidecarJson`/`contextJson` são serializados para CLOB.
   *
   * Pré-requisito (defesa em profundidade também no UPDATE): as evidências devem
   * estar `DONE` e desvinculadas (`INSPECTION_ID IS NULL`). Re-vincular um asset
   * já usado corromperia silenciosamente a vistoria anterior.
   */
  async createInspectionBase(tx: OracleTx, params: CreateInspectionBaseParams): Promise<void> {
    const submittedAt = new Date()

    await tx.execute(
      `INSERT INTO FR_INSPECTIONS
         (ID, EQUIPMENT_ID, FARM_ID, OPERATOR_ID, CLIENT_REQUEST_ID, OPERATION_MODE, STATUS,
          GPS_LAT, GPS_LNG, GPS_ACCURACY_M, SIDECAR_JSON, CONTEXT_JSON, OCCURRED_AT)
       VALUES
         (:id, :equipmentId, :farmId, :operatorId, :clientRequestId, :operationMode, 'DRAFT',
          :gpsLat, :gpsLng, :gpsAccuracyM, :sidecarJson, :contextJson, :occurredAt)`,
      {
        id: params.inspectionId,
        equipmentId: params.equipmentId,
        farmId: params.farmId,
        operatorId: params.operatorId,
        clientRequestId: params.clientRequestId,
        operationMode: params.operationMode,
        gpsLat: params.gps?.lat ?? null,
        gpsLng: params.gps?.lng ?? null,
        gpsAccuracyM: params.gps?.accuracyM ?? null,
        sidecarJson: clobJson(params.sidecarJson),
        contextJson: clobJson(params.contextJson),
        occurredAt: tz(params.occurredAt),
      },
    )

    await tx.execute(
      `UPDATE FR_INSPECTIONS SET STATUS = 'SUBMITTED', SUBMITTED_AT = :submittedAt WHERE ID = :id`,
      { submittedAt: tz(submittedAt), id: params.inspectionId },
    )

    for (const item of params.checklist) {
      await tx.execute(
        `INSERT INTO FR_INSPECTION_CHECKLIST (INSPECTION_ID, ITEM_CODE, PASSED) VALUES (:inspectionId, :itemCode, :passed)`,
        { inspectionId: params.inspectionId, itemCode: item.itemCode, passed: item.passed ? 1 : 0 },
      )
    }

    if (params.evidenceAssetIds.length > 0) {
      const list = bindList('evidence', params.evidenceAssetIds)
      await tx.execute(
        `UPDATE FR_EVIDENCE_ASSETS SET INSPECTION_ID = :inspectionId
         WHERE ID IN (${list.sql}) AND STATUS = 'DONE' AND INSPECTION_ID IS NULL`,
        { inspectionId: params.inspectionId, ...list.binds },
      )
    }
  }

  // -- Operação de campo (S3/S4) ----------------------------------------------

  /** Insere a operação em START_PENDING (contêiner temporal do uso do equipamento). */
  async createOperation(tx: OracleTx, params: CreateOperationParams): Promise<void> {
    if (params.guardOpen !== false) {
      await tx.execute('SELECT ID FROM FR_EQUIPMENT WHERE ID = :equipmentId FOR UPDATE', { equipmentId: params.equipmentId })
      const existing = await this.findOpenOperation(tx, params.equipmentId)
      if (existing) {
        throw ApiErrors.stateConflict('O equipamento já possui um turno em andamento', [
          { field: 'equipmentId', issue: 'finalize ou retome o turno existente antes de iniciar outro' },
        ])
      }
    }
    await tx.execute(
      `INSERT INTO FR_OPERATIONS
         (ID, ORGANIZATION_ID, FARM_ID, EQUIPMENT_ID, OPERATOR_ID, OPENING_INSPECTION_ID, STATUS)
       VALUES
         (:id, :organizationId, :farmId, :equipmentId, :operatorId, :openingInspectionId, :status)`,
      {
        id: params.id,
        organizationId: params.organizationId,
        farmId: params.farmId,
        equipmentId: params.equipmentId,
        operatorId: params.operatorId,
        openingInspectionId: params.openingInspectionId ?? null,
        status: params.status ?? 'START_PENDING',
      },
    )
  }

  /** Busca o turno aberto mais recente; deve ser chamada enquanto o equipamento está travado. */
  async findOpenOperation(tx: OracleTx, equipmentId: string): Promise<OpenOperationRow | null> {
    const result = await tx.execute(
      `SELECT ID, OPERATOR_ID, STATUS
       FROM FR_OPERATIONS
       WHERE EQUIPMENT_ID = :equipmentId
         AND STATUS IN ('START_PENDING', 'ACTIVE', 'PAUSED')
       ORDER BY UPDATED_AT DESC, CREATED_AT DESC
       FETCH FIRST 1 ROWS ONLY`,
      { equipmentId },
    )
    const row = (result.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!row) return null
    return {
      id: String(cell(row, 'ID')),
      operatorId: String(cell(row, 'OPERATOR_ID')),
      status: String(cell(row, 'STATUS')) as OperationStatus,
    }
  }

  /**
   * Inicia uma operação em uma única transação: lock do equipamento, dedupe do
   * turno aberto, INSERT quando necessário, transição e evento STARTED.
   */
  async startOperation(tx: OracleTx, params: StartOperationParams): Promise<{ operationId: string; created: boolean }> {
    await tx.execute('SELECT ID FROM FR_EQUIPMENT WHERE ID = :equipmentId FOR UPDATE', { equipmentId: params.equipmentId })
    const existing = await this.findOpenOperation(tx, params.equipmentId)

    if (existing && existing.operatorId !== params.operatorId) {
      throw ApiErrors.stateConflict('O equipamento já está em operação por outro operador', [
        { field: 'equipmentId', issue: 'selecione outro equipamento ou aguarde o encerramento do turno atual' },
      ])
    }

    const operationId = existing?.id ?? params.id
    const created = existing == null

    if (created) {
      await this.createOperation(tx, {
        id: operationId,
        organizationId: params.organizationId,
        farmId: params.farmId,
        equipmentId: params.equipmentId,
        operatorId: params.operatorId,
        openingInspectionId: params.openingInspectionId,
        guardOpen: false,
      })
    }

    if (!existing || existing.status === 'START_PENDING') {
      const applied = await this.transitionOperation(tx, {
        id: operationId,
        fromStatus: 'START_PENDING',
        toStatus: 'ACTIVE',
        at: params.startedAt,
      })
      if (!applied) {
        throw ApiErrors.stateConflict('O turno mudou de estado enquanto era iniciado')
      }
      await this.appendOperationEvent(tx, {
        operationId,
        eventType: 'STARTED',
        occurredAt: params.startedAt,
        requestId: params.requestId,
      })
      await this.writeAudit(tx, {
        entityType: 'operation',
        entityId: operationId,
        actorId: params.operatorId,
        action: 'STATUS_CHANGE',
        before: { status: 'START_PENDING' },
        after: { status: 'ACTIVE', at: params.startedAt.toISOString(), created },
        requestId: params.requestId,
      })
    }

    return { operationId, created }
  }

  /** Append-only: registra um evento no ledger da operação. */
  async appendOperationEvent(tx: OracleTx, params: AppendOperationEventParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_OPERATION_EVENTS (OPERATION_ID, EVENT_TYPE, OCCURRED_AT, REQUEST_ID)
       VALUES (:operationId, :eventType, :occurredAt, :requestId)`,
      {
        operationId: params.operationId,
        eventType: params.eventType,
        occurredAt: tz(params.occurredAt),
        requestId: params.requestId ?? null,
      },
    )
  }

  /**
   * Transição de estado da operação (otimista pelo `WHERE STATUS = :fromStatus`).
   * Mapa de coluna de estado por (toStatus, fromStatus):
   *   START_PENDING→ACTIVE → STARTED_AT; PAUSED→ACTIVE → RESUMED_AT;
   *   ACTIVE→PAUSED → PAUSED_AT; *→FINISHED → FINISHED_AT; *→CANCELLED → CANCELLED_AT.
   * Retorna `false` quando a linha não casa (estado já mudou concorrentemente).
   */
  async transitionOperation(tx: OracleTx, params: TransitionOperationParams): Promise<boolean> {
    const column = OPERATION_STATE_COLUMN[params.toStatus]?.[params.fromStatus]
    if (!column) {
      throw new Error(`Transição inválida de operação: ${params.fromStatus} → ${params.toStatus}`)
    }
    const updated = await tx.execute(
      `UPDATE FR_OPERATIONS
       SET STATUS = :toStatus, ${column} = :at, UPDATED_AT = SYSTIMESTAMP
       WHERE ID = :id AND STATUS = :fromStatus`,
      { toStatus: params.toStatus, at: tz(params.at), id: params.id, fromStatus: params.fromStatus },
    )
    return (updated.rowsAffected ?? 0) > 0
  }

  /**
   * Insere leitura de horímetro com validação de monotonicidade por equipamento.
   * Leitura regressiva (valueHours < MAX registrado) é rejeitada com 409, exceto quando
   * a fonte é `DERIVED_SESSION_TIME` (derivação interna de sessão — não é medição).
   */
  async insertMeterReading(tx: OracleTx, params: InsertMeterReadingParams): Promise<void> {
    // Serializa leituras por equipamento: trava a linha do ativo (FOR UPDATE) para
    // impedir a corrida check-then-insert (duas leituras concorrentes passarem a
    // checagem de monotonicidade e persistirem regressão no ledger append-only).
    await tx.execute('SELECT ID FROM FR_EQUIPMENT WHERE ID = :equipmentId FOR UPDATE', { equipmentId: params.equipmentId })
    const maxRows = await tx.execute(
      `SELECT COALESCE(MAX(VALUE_HOURS), -1) AS MAXV FROM FR_METER_READINGS WHERE EQUIPMENT_ID = :equipmentId`,
      { equipmentId: params.equipmentId },
    )
    const maxValue = Number(cell((maxRows.rows?.[0] as OracleRow) ?? {}, 'MAXV') ?? -1)
    if (params.valueHours < maxValue && params.source !== 'DERIVED_SESSION_TIME') {
      throw ApiErrors.stateConflict(
        'Leitura de horímetro regressiva: valor inferior ao último registrado para o equipamento',
        [
          {
            field: 'valueHours',
            issue: `leitura ${params.valueHours} < último registrado ${maxValue}`,
          },
        ],
      )
    }

    await tx.execute(
      `INSERT INTO FR_METER_READINGS
         (ID, EQUIPMENT_ID, OPERATION_ID, INSPECTION_ID, VALUE_HOURS, CAPTURED_AT, SOURCE,
          PROVENANCE, QUALITY, OPERATOR_ID, IS_ESTIMATED, IDEMPOTENCY_KEY)
       VALUES
         (:id, :equipmentId, :operationId, :inspectionId, :valueHours, :capturedAt, :source,
          :provenance, :quality, :operatorId, :isEstimated, :idempotencyKey)`,
      {
        id: params.id,
        equipmentId: params.equipmentId,
        operationId: params.operationId ?? null,
        inspectionId: params.inspectionId ?? null,
        valueHours: params.valueHours,
        capturedAt: tz(params.capturedAt),
        source: params.source,
        provenance: params.provenance ?? null,
        quality: params.quality ?? null,
        operatorId: params.operatorId ?? null,
        isEstimated: params.isEstimated ? 1 : 0,
        idempotencyKey: params.idempotencyKey ?? null,
      },
    )
  }

  /**
   * Finaliza a operação: transição ACTIVE|PAUSED → FINISHED e, quando informada, grava a
   * leitura final do horímetro em `FINAL_METER_READING`. Retorna `false` em corrida.
   */
  async finalizeOperation(tx: OracleTx, params: FinalizeOperationParams): Promise<boolean> {
    const updated = await tx.execute(
      `UPDATE FR_OPERATIONS
       SET STATUS = 'FINISHED', FINISHED_AT = :finishedAt, UPDATED_AT = SYSTIMESTAMP
       WHERE ID = :id AND STATUS IN ('ACTIVE', 'PAUSED')`,
      { finishedAt: tz(params.finishedAt), id: params.id },
    )
    const applied = (updated.rowsAffected ?? 0) > 0
    if (applied && params.finalMeterReading != null) {
      await tx.execute(
        'UPDATE FR_OPERATIONS SET FINAL_METER_READING = :reading WHERE ID = :id',
        { reading: params.finalMeterReading, id: params.id },
      )
    }
    return applied
  }

  // -- Auditoria --------------------------------------------------------------

  async writeAudit(tx: OracleTx, params: WriteAuditParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_AUDIT_LOG (ENTITY_TYPE, ENTITY_ID, ACTOR_ID, ACTION, BEFORE_JSON, AFTER_JSON, REQUEST_ID)
       VALUES (:entityType, :entityId, :actorId, :action, :beforeJson, :afterJson, :requestId)`,
      {
        entityType: params.entityType,
        entityId: params.entityId,
        actorId: params.actorId ?? null,
        action: params.action,
        beforeJson: clobJson(params.before),
        afterJson: clobJson(params.after),
        requestId: params.requestId ?? null,
      },
    )
  }

  // -- Selo (S1·b2) ------------------------------------------------------------

  /**
   * Revoga o selo em transação única: `FR_SEALS` → REVOKED, desativa o QR token ativo
   * e limpa o espelho do equipamento (`SEAL_EXPIRED`/`current_seal_id`). Idempotente:
   * REVOKED/EXPIRED → no-op; DRAFT/SUPERSEDED → 409. Concorrência protegida pelo
   * `WHERE STATUS='ACTIVE'` no UPDATE (mesma semântica do seal-service Postgres).
   */
  async revokeSeal(tx: OracleTx, params: RevokeSealOracleParams): Promise<RevokeSealOracleResult> {
    const requestId = params.requestId
    const rows = await tx.execute(
      'SELECT ID, STATUS, EQUIPMENT_ID FROM FR_SEALS WHERE ID = :id FETCH FIRST 1 ROWS ONLY',
      { id: params.sealId },
    )
    const seal = (rows.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!seal) throw ApiErrors.notFound('Selo não encontrado', { requestId })

    const status = String(cell(seal, 'STATUS') ?? '')
    if (status === 'REVOKED' || status === 'EXPIRED') {
      return { sealId: params.sealId, applied: false, status: status as SealStatus }
    }
    if (status !== 'ACTIVE') {
      throw ApiErrors.stateConflict(
        `Selo não pode ser revogado no estado ${status}`,
        [{ field: 'status', issue: `revogação só é aplicável a ACTIVE (${status})` }],
        { requestId },
      )
    }

    const equipmentId = String(cell(seal, 'EQUIPMENT_ID'))
    const revokedAt = params.revokedAt ?? new Date()

    const updated = await tx.execute(
      `UPDATE FR_SEALS
       SET STATUS = 'REVOKED', REVOCATION_REASON = :reason, REVOKED_AT = :revokedAt, REVOKED_BY = :revokedBy
       WHERE ID = :id AND STATUS = 'ACTIVE'`,
      { reason: params.reason, revokedAt: tz(revokedAt), revokedBy: params.revokedByClerkId, id: params.sealId },
    )

    if (!updated.rowsAffected || updated.rowsAffected === 0) {
      // Concorrência: outro request revogou/expirou no meio — re-lê e responde no-op.
      const cur = await tx.execute('SELECT STATUS FROM FR_SEALS WHERE ID = :id FETCH FIRST 1 ROWS ONLY', { id: params.sealId })
      const curStatus = String(cell((cur.rows?.[0] as OracleRow) ?? {}, 'STATUS') ?? '')
      if (curStatus === 'REVOKED' || curStatus === 'EXPIRED') {
        return { sealId: params.sealId, applied: false, status: curStatus as SealStatus }
      }
      throw ApiErrors.stateConflict(
        `Selo não pode ser revogado no estado ${curStatus}`,
        [{ field: 'status', issue: `revogação só é aplicável a ACTIVE (${curStatus})` }],
        { requestId },
      )
    }

    await tx.execute(
      'UPDATE FR_QR_TOKENS SET ACTIVE = 0, REVOKED_AT = :revokedAt WHERE SEAL_ID = :sealId AND ACTIVE = 1',
      { revokedAt: tz(revokedAt), sealId: params.sealId },
    )
    await tx.execute(
      `UPDATE FR_EQUIPMENT SET STATUS = 'SEAL_EXPIRED', CURRENT_SEAL_ID = NULL WHERE ID = :equipmentId`,
      { equipmentId },
    )

    return { sealId: params.sealId, applied: true, status: 'REVOKED' }
  }

  /**
   * Rotaciona o QR de um selo vigente (reemissão do token): trava a linha do selo
   * (`FOR UPDATE`) para serializar rotações concorrentes, desativa os tokens ativos
   * anteriores e insere um novo token ATIVO com o hash recebido. O token em claro
   * nunca chega aqui — a rota só passa o SHA-256. Não altera `FR_SEALS.TOKEN_HASH`
   * (a validação pública resolve por `FR_QR_TOKENS`), nem o estado do selo/espelho.
   */
  async rotateQrToken(tx: OracleTx, params: RotateQrTokenParams): Promise<void> {
    // Relê o status já com a linha travada: a checagem da rota roda fora da transação e
    // um selo revogado/expirado nessa janela não pode ganhar token ATIVO.
    const locked = await tx.execute('SELECT ID, STATUS FROM FR_SEALS WHERE ID = :sealId FOR UPDATE', { sealId: params.sealId })
    const lockedSeal = (locked.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!lockedSeal) throw ApiErrors.notFound('Selo não encontrado', { requestId: params.requestId })
    const lockedStatus = String(cell(lockedSeal, 'STATUS') ?? '')
    if (lockedStatus !== 'ACTIVE') {
      throw ApiErrors.stateConflict(
        `Selo não pode ter o QR reemitido no estado ${lockedStatus}`,
        [{ field: 'status', issue: `reemissão só é aplicável a ACTIVE (${lockedStatus})` }],
        { requestId: params.requestId },
      )
    }
    await tx.execute(
      'UPDATE FR_QR_TOKENS SET ACTIVE = 0, REVOKED_AT = :revokedAt WHERE SEAL_ID = :sealId AND ACTIVE = 1',
      { revokedAt: tz(params.revokedAt ?? new Date()), sealId: params.sealId },
    )
    await tx.execute(
      `INSERT INTO FR_QR_TOKENS (ID, SEAL_ID, TOKEN_HASH, ACTIVE, EXPIRES_AT)
       VALUES (:id, :sealId, :tokenHash, 1, :expiresAt)`,
      {
        id: params.id,
        sealId: params.sealId,
        tokenHash: params.tokenHash,
        expiresAt: params.expiresAt ? tz(params.expiresAt) : null,
      },
    )
  }

  // -- Dossiê (S1·b3) -----------------------------------------------------------

  /** Registra acesso ao dossiê público em `FR_DOSSIER_ACCESS_LOGS` (append-only). */
  async writeDossierAccessLog(tx: OracleTx, params: DossierAccessLogParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_DOSSIER_ACCESS_LOGS (SEAL_ID, TOKEN_HASH, IP_HASH, USER_AGENT, RESULT)
       VALUES (:sealId, :tokenHash, :ipHash, :userAgent, :result)`,
      {
        sealId: params.sealId ?? null,
        tokenHash: params.tokenHash,
        ipHash: params.ipHash,
        userAgent: params.userAgent ?? null,
        result: params.result,
      },
    )
  }

  // -- Admin (S1·b4) -------------------------------------------------------------

  /**
   * Devolve a evidência à fila (FAILED/QUEUED → QUEUED), limpando o resultado anterior
   * (`ANALYZED_AT`/`ANALYSIS_FAILURE`). O re-enfileiramento é responsabilidade da rota.
   */
  async reprocessEvidence(tx: OracleTx, id: string): Promise<void> {
    await tx.execute(
      `UPDATE FR_EVIDENCE_ASSETS
       SET STATUS = 'QUEUED', ANALYZED_AT = NULL, ANALYSIS_FAILURE = NULL
       WHERE ID = :id`,
      { id },
    )
  }

  /** Atualiza role/status de uma membership (guarda de OWNER único fica na rota). */
  async updateMembership(tx: OracleTx, params: { id: string; role: MembershipRole; status: MembershipStatus }): Promise<void> {
    await tx.execute(
      `UPDATE FR_ORG_MEMBERSHIPS SET ROLE = :role, STATUS = :status WHERE ID = :id`,
      { id: params.id, role: params.role, status: params.status },
    )
  }

  // -- Papéis / onboarding autosserviço (ADR-0006) ------------------------------

  /**
   * Abre um pedido de papel (STATUS PENDING). O índice funcional único
   * `FR_ROLE_REQ_PENDING_UQ` garante no máximo um PENDING por usuário: o replay
   * concorrente cai em ORA-00001 e a rota devolve o pedido existente.
   */
  async createRoleRequest(tx: OracleTx, params: CreateRoleRequestParams): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_ROLE_REQUESTS (ID, USER_ID, CLERK_ID, REQUESTED_ROLE, STATUS, NOTE)
       VALUES (:id, :userId, :clerkId, :requestedRole, 'PENDING', :note)`,
      {
        id: params.id,
        userId: params.userId,
        clerkId: params.clerkId,
        requestedRole: params.requestedRole,
        note: params.note ?? null,
      },
    )
  }

  /**
   * Decide um pedido PENDING (APPROVED/REJECTED). O `WHERE STATUS = 'PENDING'` torna
   * a decisão otimista: retorna `false` quando o pedido já foi decidido (corrida).
   */
  async decideRoleRequest(tx: OracleTx, params: DecideRoleRequestParams): Promise<boolean> {
    const decidedAt = params.decidedAt ?? new Date()
    const updated = await tx.execute(
      `UPDATE FR_ROLE_REQUESTS
       SET STATUS = :status, DECIDED_BY = :decidedBy, DECISION_NOTE = :decisionNote, DECIDED_AT = :decidedAt
       WHERE ID = :id AND STATUS = 'PENDING'`,
      {
        status: params.status,
        decidedBy: params.decidedBy,
        decisionNote: params.decisionNote ?? null,
        decidedAt: tz(decidedAt),
        id: params.id,
      },
    )
    return (updated.rowsAffected ?? 0) > 0
  }

  /** Espelha o papel já decidido em FR_USERS. A autoridade continua sendo o claim do Clerk. */
  async updateUserRole(tx: OracleTx, params: { clerkId: string; role: Role }): Promise<void> {
    await tx.execute(`UPDATE FR_USERS SET ROLE = :role WHERE CLERK_ID = :clerkId`, { role: params.role, clerkId: params.clerkId })
  }

  /**
   * Trava a linha do usuário até o commit. Serializa o bootstrap autosserviço por
   * usuário: duas abas concorrentes não criam duas orgs FARM (ADR-0006).
   */
  async lockUserForUpdate(tx: OracleTx, userId: string): Promise<void> {
    await tx.execute('SELECT ID FROM FR_USERS WHERE ID = :userId FOR UPDATE', { userId })
  }

  /** Primeira org FARM com membership OWNER/ADMIN ACTIVE do usuário (dentro da transação). */
  async findOwnedFarmOrg(tx: OracleTx, userId: string): Promise<{ id: string; name: string } | null> {
    const result = await tx.execute(
      `SELECT o.ID, o.NAME
       FROM FR_ORGANIZATIONS o
       INNER JOIN FR_ORG_MEMBERSHIPS m ON m.ORGANIZATION_ID = o.ID
       WHERE m.USER_ID = :userId AND m.STATUS = 'ACTIVE' AND m.ROLE IN ('OWNER', 'ADMIN')
         AND o.TYPE = 'FARM' AND o.STATUS = 'ACTIVE'
       FETCH FIRST 1 ROWS ONLY`,
      { userId },
    )
    const row = (result.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!row) return null
    return { id: String(cell(row, 'ID')), name: String(cell(row, 'NAME')) }
  }

  /**
   * Reverte APPROVED → PENDING quando a escrita do claim no Clerk falha depois da
   * decisão: mantém a fila decidível e o espelho consistente (retry é seguro).
   */
  async revertRoleRequestDecision(tx: OracleTx, id: string): Promise<boolean> {
    const updated = await tx.execute(
      `UPDATE FR_ROLE_REQUESTS
       SET STATUS = 'PENDING', DECIDED_BY = NULL, DECISION_NOTE = NULL, DECIDED_AT = NULL
       WHERE ID = :id AND STATUS = 'APPROVED'`,
      { id },
    )
    return (updated.rowsAffected ?? 0) > 0
  }

  /**
   * Reset de sandbox (dev-only): limpa as tabelas FR_* do núcleo.
   * Usa TRUNCATE (não dispara as triggers append-only — DELETE levantaria ORA-20001)
   * e quebra antes os ciclos dos espelhos derivados (equipment.current_seal_id/
   * current_profile_id) para truncar na ordem de FK. TRUNCATE é auto-commit.
   */
  async resetAppData(): Promise<void> {
    const connection = await this.connectionFactory()
    try {
      await connection.execute(
        'UPDATE FR_EQUIPMENT SET CURRENT_SEAL_ID = NULL, CURRENT_PROFILE_ID = NULL',
        {},
        { autoCommit: true },
      )
      const tables = [
        'FR_DOSSIER_ACCESS_LOGS',
        'FR_QR_TOKENS',
        'FR_SEALS',
        'FR_SCORE_SNAPSHOTS',
        'FR_GEMINI_ANALYSES',
        'FR_EQUIPMENT_PROFILES',
        'FR_REVIEWER_DECISIONS',
        'FR_INSPECTION_CHECKLIST',
        'FR_EVIDENCE_ASSETS',
        'FR_INSPECTIONS',
        'FR_EQUIPMENT',
        'FR_SOMPO_ASSIGNMENTS',
        'FR_AUDIT_LOG',
        'FR_IDEMPOTENCY_KEYS',
        'FR_ROLE_REQUESTS',
      ]
      for (const table of tables) {
        await connection.execute(`TRUNCATE TABLE ${table}`)
      }
    } finally {
      await connection.close()
    }
  }

  // -- Pipeline de vistoria (S1·d) --------------------------------------------

  /** Persiste a análise Gemini (fonte do score de vistoria — formato B). */
  async insertGeminiAnalysis(
    tx: OracleTx,
    params: {
      id: string
      inspectionId: string
      attempt: number
      model: string
      modelVersion: string | null
      finishReason: string
      riskScore: number
      classification: string
      aiConfidence: number
      needsHumanReview: boolean
      recommendation: string | null
      axisFactors: unknown
      divergence: unknown
      evidenceFlags: unknown
      rawResponse: unknown
      promptHash: string | null
      promptVersion: string
      schemaVersion: string
      rubricVersion: string
      generationConfig: unknown
      photoHashes: unknown
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_GEMINI_ANALYSES
         (ID, INSPECTION_ID, ATTEMPT, MODEL, MODEL_VERSION, FINISH_REASON, RISK_SCORE, CLASSIFICATION,
          AI_CONFIDENCE, NEEDS_HUMAN_REVIEW, RECOMMENDATION, AXIS_FACTORS, DIVERGENCE, EVIDENCE_FLAGS,
          RAW_RESPONSE, PROMPT_HASH, PROMPT_VERSION, SCHEMA_VERSION, RUBRIC_VERSION, GENERATION_CONFIG, PHOTO_HASHES)
       VALUES
         (:id, :inspectionId, :attempt, :model, :modelVersion, :finishReason, :riskScore, :classification,
          :aiConfidence, :needsHumanReview, :recommendation, :axisFactors, :divergence, :evidenceFlags,
          :rawResponse, :promptHash, :promptVersion, :schemaVersion, :rubricVersion, :generationConfig, :photoHashes)`,
      {
        id: params.id,
        inspectionId: params.inspectionId,
        attempt: params.attempt,
        model: params.model,
        modelVersion: params.modelVersion ?? 'UNKNOWN',
        finishReason: params.finishReason,
        riskScore: params.riskScore,
        classification: params.classification,
        aiConfidence: params.aiConfidence,
        needsHumanReview: params.needsHumanReview ? 1 : 0,
        recommendation: params.recommendation,
        axisFactors: clobJson(params.axisFactors),
        divergence: clobJson(params.divergence),
        evidenceFlags: clobJson(params.evidenceFlags),
        rawResponse: clobJson(params.rawResponse),
        promptHash: params.promptHash,
        promptVersion: params.promptVersion,
        schemaVersion: params.schemaVersion,
        rubricVersion: params.rubricVersion,
        generationConfig: clobJson(params.generationConfig),
        photoHashes: clobJson(params.photoHashes),
      },
    )
  }

  /** Persiste o score snapshot imutável (hash chain por equipamento). */
  async insertScoreSnapshot(
    tx: OracleTx,
    params: {
      id: string
      inspectionId: string
      geminiAnalysisId: string
      riskScore: number
      classification: string
      axisFactors: unknown
      divergence: unknown
      evidenceFlags: unknown
      recommendation: string | null
      aiConfidence: number
      needsHumanReview: boolean
      guardianVerdicts: unknown
      guardianReviewRequired: boolean
      criticalFailuresCount: number
      rowHash: string
      prevHash: string | null
      promptHash: string | null
      promptVersion: string
      schemaVersion: string
      rubricVersion: string
      generationConfig: unknown
      photoHashes: unknown
      configHash: string | null
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_SCORE_SNAPSHOTS
         (ID, INSPECTION_ID, GEMINI_ANALYSIS_ID, RISK_SCORE, CLASSIFICATION, AXIS_FACTORS, DIVERGENCE,
          EVIDENCE_FLAGS, RECOMMENDATION, AI_CONFIDENCE, NEEDS_HUMAN_REVIEW, GUARDIAN_VERDICTS,
          GUARDIAN_REVIEW_REQUIRED, CRITICAL_FAILURES_COUNT, ROW_HASH, PREV_HASH, PROMPT_HASH,
          PROMPT_VERSION, SCHEMA_VERSION, RUBRIC_VERSION, GENERATION_CONFIG, PHOTO_HASHES, CONFIG_HASH)
       VALUES
         (:id, :inspectionId, :geminiAnalysisId, :riskScore, :classification, :axisFactors, :divergence,
          :evidenceFlags, :recommendation, :aiConfidence, :needsHumanReview, :guardianVerdicts,
          :guardianReviewRequired, :criticalFailuresCount, :rowHash, :prevHash, :promptHash,
          :promptVersion, :schemaVersion, :rubricVersion, :generationConfig, :photoHashes, :configHash)`,
      {
        id: params.id,
        inspectionId: params.inspectionId,
        geminiAnalysisId: params.geminiAnalysisId,
        riskScore: params.riskScore,
        classification: params.classification,
        axisFactors: clobJson(params.axisFactors),
        divergence: clobJson(params.divergence),
        evidenceFlags: clobJson(params.evidenceFlags),
        recommendation: params.recommendation,
        aiConfidence: params.aiConfidence,
        needsHumanReview: params.needsHumanReview ? 1 : 0,
        guardianVerdicts: clobJson(params.guardianVerdicts),
        guardianReviewRequired: params.guardianReviewRequired ? 1 : 0,
        criticalFailuresCount: params.criticalFailuresCount,
        rowHash: params.rowHash,
        prevHash: params.prevHash,
        promptHash: params.promptHash,
        promptVersion: params.promptVersion,
        schemaVersion: params.schemaVersion,
        rubricVersion: params.rubricVersion,
        generationConfig: clobJson(params.generationConfig),
        photoHashes: clobJson(params.photoHashes),
        configHash: params.configHash,
      },
    )
  }

  /**
   * Persiste o perfil do equipamento (append-only + supersede + espelho). Idempotente
   * por janela: se o vigente cobre a MESMA janela (included_count/min_at/max_at), no-op.
   */
  async persistEquipmentProfile(
    tx: OracleTx,
    params: {
      id: string
      equipmentId: string
      recomputeReason: string
      recomputeKey: string
      configHash: string
      profileVersion: string
      window: unknown
      verdictJson: unknown
      assetScore: number
      assetClassification: string
      trend: string
      sealEligible: boolean
      aiConfidence: number | null
      needsHumanReview: boolean
      model: string
      modelVersion: string | null
      finishReason: string | null
      rowHash: string
      prevHash: string | null
    },
  ): Promise<void> {
    const sameWindow = (a: unknown, b: unknown): boolean => {
      if (!a || !b) return false
      const wa = a as { included_count?: number; min_at?: string; max_at?: string }
      const wb = b as { included_count?: number; min_at?: string; max_at?: string }
      return wa.included_count === wb.included_count && wa.min_at === wb.min_at && wa.max_at === wb.max_at
    }

    const current = await tx.execute(
      'SELECT WINDOW FROM FR_EQUIPMENT_PROFILES WHERE EQUIPMENT_ID = :equipmentId AND SUPERSEDED_BY IS NULL FETCH FIRST 1 ROWS ONLY',
      { equipmentId: params.equipmentId },
      readOptions(),
    )
    const currentRow = (current.rows?.[0] ?? undefined) as OracleRow | undefined
    const currentWindow = currentRow ? JSON.parse(String(cell(currentRow, 'WINDOW') ?? '{}')) : null
    if (currentWindow && sameWindow(currentWindow, params.window)) return

    // Libera o índice de perfil vigente antes do insert. A transação protege o
    // estado anterior se a criação do novo perfil falhar.
    await tx.execute(
      'UPDATE FR_EQUIPMENT_PROFILES SET SUPERSEDED_BY = :newId WHERE EQUIPMENT_ID = :equipmentId AND SUPERSEDED_BY IS NULL',
      { newId: params.id, equipmentId: params.equipmentId },
    )

    await tx.execute(
      `INSERT INTO FR_EQUIPMENT_PROFILES
         (ID, EQUIPMENT_ID, RECOMPUTE_REASON, RECOMPUTE_KEY, CONFIG_HASH, PROFILE_VERSION, WINDOW,
          VERDICT_JSON, ASSET_SCORE, ASSET_CLASSIFICATION, TREND, SEAL_ELIGIBLE, AI_CONFIDENCE,
          NEEDS_HUMAN_REVIEW, MODEL, MODEL_VERSION, FINISH_REASON, ROW_HASH, PREV_HASH)
       VALUES
         (:id, :equipmentId, :recomputeReason, :recomputeKey, :configHash, :profileVersion, :window,
          :verdictJson, :assetScore, :assetClassification, :trend, :sealEligible, :aiConfidence,
          :needsHumanReview, :model, :modelVersion, :finishReason, :rowHash, :prevHash)`,
      {
        id: params.id,
        equipmentId: params.equipmentId,
        recomputeReason: params.recomputeReason,
        recomputeKey: params.recomputeKey,
        configHash: params.configHash,
        profileVersion: params.profileVersion,
        window: clobJson(params.window),
        verdictJson: clobJson(params.verdictJson),
        assetScore: params.assetScore,
        assetClassification: params.assetClassification,
        trend: params.trend,
        sealEligible: params.sealEligible ? 1 : 0,
        aiConfidence: params.aiConfidence,
        needsHumanReview: params.needsHumanReview ? 1 : 0,
        model: params.model,
        modelVersion: params.modelVersion ?? 'UNKNOWN',
        finishReason: params.finishReason,
        rowHash: params.rowHash,
        prevHash: params.prevHash,
      },
    )

    // Espelho derivado no equipamento (mesma tx do insert).
    await tx.execute('UPDATE FR_EQUIPMENT SET CURRENT_PROFILE_ID = :profileId WHERE ID = :equipmentId', {
      profileId: params.id,
      equipmentId: params.equipmentId,
    })
  }

  /** Transição de status da vistoria pós-análise (PENDING_REVIEW | PROCESSING_FAILED). */
  async updateInspectionStatus(
    tx: OracleTx,
    params: { id: string; status: string; processedAt: Date; failureReason?: string | null },
  ): Promise<void> {
    await tx.execute(
      `UPDATE FR_INSPECTIONS SET STATUS = :status, PROCESSED_AT = :processedAt, FAILURE_REASON = :failureReason WHERE ID = :id`,
      { status: params.status, processedAt: tz(params.processedAt), failureReason: params.failureReason ?? null, id: params.id },
    )
  }

  /** ROW_HASH do snapshot mais recente do equipamento (hash chain). */
  async getLastSnapshotPrevHash(tx: OracleTx, equipmentId: string): Promise<string | null> {
    const rows = await tx.execute(
      `SELECT s.ROW_HASH FROM FR_SCORE_SNAPSHOTS s
       INNER JOIN FR_INSPECTIONS i ON i.ID = s.INSPECTION_ID
       WHERE i.EQUIPMENT_ID = :equipmentId ORDER BY s.CREATED_AT DESC FETCH FIRST 1 ROWS ONLY`,
      { equipmentId },
    )
    const row = (rows.rows?.[0] ?? undefined) as OracleRow | undefined
    return row ? String(cell(row, 'ROW_HASH')) : null
  }

  // -- Alertas operacionais (S5) ----------------------------------------------

  /**
   * Insere um alerta operacional com deduplicação por DEDUPE_KEY: se a chave já
   * existe, não duplica (replay idempotente). Retorna o id e se foi criado.
   */
  async insertAlert(
    tx: OracleTx,
    params: {
      id: string
      organizationId?: string | null
      farmId?: string | null
      equipmentId?: string | null
      operationId?: string | null
      severity: string
      type: string
      title: string
      detail?: string | null
      action?: string | null
      dedupeKey: string
      occurredAt: Date
      replayId?: string | null
      source: string
      provenance?: string | null
    },
  ): Promise<{ id: string; created: boolean }> {
    const existing = await tx.execute(
      'SELECT ID FROM FR_OPERATIONAL_ALERTS WHERE DEDUPE_KEY = :dedupeKey FETCH FIRST 1 ROWS ONLY',
      { dedupeKey: params.dedupeKey },
    )
    const existingRow = (existing.rows?.[0] ?? undefined) as OracleRow | undefined
    if (existingRow) return { id: String(cell(existingRow, 'ID')), created: false }

    await tx.execute(
      `INSERT INTO FR_OPERATIONAL_ALERTS
         (ID, ORGANIZATION_ID, FARM_ID, EQUIPMENT_ID, OPERATION_ID, SEVERITY, TYPE, TITLE, DETAIL,
          ACTION, STATUS, DEDUPE_KEY, OCCURRED_AT, REPLAY_ID, SOURCE, PROVENANCE)
       VALUES
         (:id, :organizationId, :farmId, :equipmentId, :operationId, :severity, :type, :title, :detail,
          :action, 'OPEN', :dedupeKey, :occurredAt, :replayId, :source, :provenance)`,
      {
        id: params.id,
        organizationId: params.organizationId ?? null,
        farmId: params.farmId ?? null,
        equipmentId: params.equipmentId ?? null,
        operationId: params.operationId ?? null,
        severity: params.severity,
        type: params.type,
        title: params.title,
        detail: params.detail ?? null,
        action: params.action ?? null,
        dedupeKey: params.dedupeKey,
        occurredAt: tz(params.occurredAt),
        replayId: params.replayId ?? null,
        source: params.source,
        provenance: params.provenance ?? null,
      },
    )
    await tx.execute(
      `INSERT INTO FR_ALERT_EVENTS (ALERT_ID, EVENT_TYPE, OCCURRED_AT) VALUES (:alertId, 'EMITTED', :occurredAt)`,
      { alertId: params.id, occurredAt: tz(params.occurredAt) },
    )
    return { id: params.id, created: true }
  }

  /** Reconhece um alerta (STATUS OPEN → ACKNOWLEDGED) + evento. */
  async acknowledgeAlert(tx: OracleTx, params: { id: string; actorId?: string | null; at: Date }): Promise<boolean> {
    const updated = await tx.execute(
      `UPDATE FR_OPERATIONAL_ALERTS SET STATUS = 'ACKNOWLEDGED' WHERE ID = :id AND STATUS = 'OPEN'`,
      { id: params.id },
    )
    if (!updated.rowsAffected || updated.rowsAffected === 0) return false
    await tx.execute(
      `INSERT INTO FR_ALERT_EVENTS (ALERT_ID, EVENT_TYPE, ACTOR_ID, OCCURRED_AT) VALUES (:alertId, 'ACKNOWLEDGED', :actorId, :at)`,
      { alertId: params.id, actorId: params.actorId ?? null, at: tz(params.at) },
    )
    return true
  }

  /** Resolve um alerta (STATUS → RESOLVED) + evento. */
  async resolveAlert(tx: OracleTx, params: { id: string; actorId?: string | null; at: Date }): Promise<boolean> {
    const updated = await tx.execute(
      `UPDATE FR_OPERATIONAL_ALERTS SET STATUS = 'RESOLVED' WHERE ID = :id AND STATUS IN ('OPEN','ACKNOWLEDGED')`,
      { id: params.id },
    )
    if (!updated.rowsAffected || updated.rowsAffected === 0) return false
    await tx.execute(
      `INSERT INTO FR_ALERT_EVENTS (ALERT_ID, EVENT_TYPE, ACTOR_ID, OCCURRED_AT) VALUES (:alertId, 'RESOLVED', :actorId, :at)`,
      { alertId: params.id, actorId: params.actorId ?? null, at: tz(params.at) },
    )
    return true
  }

  // -- Geofence (S7) -------------------------------------------------------------

  /** Cria uma nova versão da cerca da fazenda (VERSION = MAX+1) e desativa as anteriores. */
  async upsertGeofence(
    tx: OracleTx,
    params: {
      id: string
      organizationId: string
      farmId: string
      polygon: unknown
      origin: string
      authorId?: string | null
      validFrom: Date
    },
  ): Promise<void> {
    const versionRows = await tx.execute('SELECT COALESCE(MAX(VERSION), 0) AS MAXV FROM FR_GEOFENCES WHERE FARM_ID = :farmId', { farmId: params.farmId })
    const nextVersion = Number(cell((versionRows.rows?.[0] as OracleRow) ?? {}, 'MAXV') ?? 0) + 1

    // Desativa a vigente (append-only por versão; só a nova fica ACTIVE).
    await tx.execute('UPDATE FR_GEOFENCES SET ACTIVE = 0 WHERE FARM_ID = :farmId AND ACTIVE = 1', { farmId: params.farmId })

    await tx.execute(
      `INSERT INTO FR_GEOFENCES (ID, ORGANIZATION_ID, FARM_ID, VERSION, POLYGON_JSON, ORIGIN, AUTHOR_ID, VALID_FROM, ACTIVE)
       VALUES (:id, :organizationId, :farmId, :version, :polygonJson, :origin, :authorId, :validFrom, 1)`,
      {
        id: params.id,
        organizationId: params.organizationId,
        farmId: params.farmId,
        version: nextVersion,
        polygonJson: clobJson(params.polygon),
        origin: params.origin,
        authorId: params.authorId ?? null,
        validFrom: tz(params.validFrom),
      },
    )
  }

  /** Registra a avaliação de um ponto contra a cerca (resultado factual). */
  async insertLocationEvaluation(
    tx: OracleTx,
    params: {
      farmId: string
      equipmentId?: string | null
      lat: number
      lng: number
      gpsAccuracyM?: number | null
      insideFence: boolean
      geofenceId?: string | null
      evaluatedAt: Date
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_LOCATION_EVALUATIONS (FARM_ID, EQUIPMENT_ID, LAT, LNG, GPS_ACCURACY_M, INSIDE_FENCE, GEOFENCE_ID, EVALUATED_AT)
       VALUES (:farmId, :equipmentId, :lat, :lng, :gpsAccuracyM, :insideFence, :geofenceId, :evaluatedAt)`,
      {
        farmId: params.farmId,
        equipmentId: params.equipmentId ?? null,
        lat: params.lat,
        lng: params.lng,
        gpsAccuracyM: params.gpsAccuracyM ?? null,
        insideFence: params.insideFence ? 1 : 0,
        geofenceId: params.geofenceId ?? null,
        evaluatedAt: tz(params.evaluatedAt),
      },
    )
  }

  // -- Contexto climático/hídrico (S6) ------------------------------------------

  /** Persiste um snapshot de clima (FR_WEATHER_SNAPSHOTS). */
  async insertWeatherSnapshot(
    tx: OracleTx,
    params: {
      id: string
      farmId?: string | null
      operationId?: string | null
      lat: number
      lng: number
      provider: string
      fetchedAt: Date
      tempC?: number | null
      humidityPct?: number | null
      windSpeedKmh?: number | null
      windGustKmh?: number | null
      precipitationMm?: number | null
      weatherCode?: number | null
      riskLevel: string
      rawJson?: unknown
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_WEATHER_SNAPSHOTS
         (ID, FARM_ID, OPERATION_ID, LAT, LNG, PROVIDER, FETCHED_AT, TEMP_C, HUMIDITY_PCT,
          WIND_SPEED_KMH, WIND_GUST_KMH, PRECIPITATION_MM, WEATHER_CODE, RISK_LEVEL, RAW_JSON)
       VALUES
         (:id, :farmId, :operationId, :lat, :lng, :provider, :fetchedAt, :tempC, :humidityPct,
          :windSpeedKmh, :windGustKmh, :precipitationMm, :weatherCode, :riskLevel, :rawJson)`,
      {
        id: params.id,
        farmId: params.farmId ?? null,
        operationId: params.operationId ?? null,
        lat: params.lat,
        lng: params.lng,
        provider: params.provider,
        fetchedAt: tz(params.fetchedAt),
        tempC: params.tempC ?? null,
        humidityPct: params.humidityPct ?? null,
        windSpeedKmh: params.windSpeedKmh ?? null,
        windGustKmh: params.windGustKmh ?? null,
        precipitationMm: params.precipitationMm ?? null,
        weatherCode: params.weatherCode ?? null,
        riskLevel: params.riskLevel,
        rawJson: clobJson(params.rawJson ?? null),
      },
    )
  }

  /** Persiste um snapshot hídrico (FR_HYDRIC_SNAPSHOTS). */
  async insertHydricSnapshot(
    tx: OracleTx,
    params: {
      id: string
      farmId?: string | null
      operationId?: string | null
      lat: number
      lng: number
      provider: string
      fetchedAt: Date
      riverDischarge?: number | null
      floodRisk: string
      riskLevel: string
      rawJson?: unknown
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_HYDRIC_SNAPSHOTS
         (ID, FARM_ID, OPERATION_ID, LAT, LNG, PROVIDER, FETCHED_AT, RIVER_DISCHARGE, FLOOD_RISK, RISK_LEVEL, RAW_JSON)
       VALUES
         (:id, :farmId, :operationId, :lat, :lng, :provider, :fetchedAt, :riverDischarge, :floodRisk, :riskLevel, :rawJson)`,
      {
        id: params.id,
        farmId: params.farmId ?? null,
        operationId: params.operationId ?? null,
        lat: params.lat,
        lng: params.lng,
        provider: params.provider,
        fetchedAt: tz(params.fetchedAt),
        riverDischarge: params.riverDischarge ?? null,
        floodRisk: params.floodRisk,
        riskLevel: params.riskLevel,
        rawJson: clobJson(params.rawJson ?? null),
      },
    )
  }

  /** Upsert do crosswalk app↔telemetria (MERGE por (equipment_id, frota_id)). */
  async upsertCrosswalk(
    tx: OracleTx,
    params: {
      id: string
      organizationId: string
      farmId?: string | null
      equipmentId: string
      telemetryFrotaId: string
      validFrom: Date
      validUntil?: Date | null
      status: string
      confidence?: number | null
      justification?: string | null
    },
  ): Promise<void> {
    await tx.execute(
      `MERGE INTO FR_EQUIPMENT_CROSSWALK c
       USING (SELECT :equipmentId AS EQUIPMENT_ID, :telemetryFrotaId AS TELEMETRY_FROTA_ID FROM DUAL) s
       ON (c.EQUIPMENT_ID = s.EQUIPMENT_ID AND c.TELEMETRY_FROTA_ID = s.TELEMETRY_FROTA_ID)
       WHEN MATCHED THEN UPDATE SET c.FARM_ID = :farmId, c.VALID_FROM = :validFrom, c.VALID_UNTIL = :validUntil,
         c.STATUS = :status, c.CONFIDENCE = :confidence, c.JUSTIFICATION = :justification
       WHEN NOT MATCHED THEN INSERT (ID, ORGANIZATION_ID, FARM_ID, EQUIPMENT_ID, TELEMETRY_FROTA_ID,
         VALID_FROM, VALID_UNTIL, STATUS, CONFIDENCE, JUSTIFICATION)
         VALUES (:id, :organizationId, :farmId, :equipmentId, :telemetryFrotaId, :validFrom, :validUntil, :status, :confidence, :justification)`,
      {
        id: params.id,
        organizationId: params.organizationId,
        farmId: params.farmId ?? null,
        equipmentId: params.equipmentId,
        telemetryFrotaId: params.telemetryFrotaId,
        validFrom: tz(params.validFrom),
        validUntil: params.validUntil ? tz(params.validUntil) : null,
        status: params.status,
        confidence: params.confidence ?? null,
        justification: params.justification ?? null,
      },
    )
  }

  // -- Paridade de escrita (S9 / F2): evidência, decisão, selo, assignment ----------

  /** Insere um asset de evidência (mock QUEUED → DONE é transição posterior). */
  async insertEvidenceAsset(
    tx: OracleTx,
    params: {
      id: string
      inspectionId: string | null
      uploadId: string
      slot: string
      contentType: string
      sizeBytes: number
      sha256: string
      phash: string
      exifDeclared: unknown
      declaredQuality: string
      status?: string
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_EVIDENCE_ASSETS
         (ID, INSPECTION_ID, UPLOAD_ID, SLOT, CONTENT_TYPE, SIZE_BYTES, SHA256, PHASH,
          EXIF_DECLARED, DECLARED_QUALITY, STATUS, ANALYSIS_ATTEMPTS)
       VALUES
         (:id, :inspectionId, :uploadId, :slot, :contentType, :sizeBytes, :sha256, :phash,
          :exifDeclared, :declaredQuality, :status, 0)`,
      {
        id: params.id,
        inspectionId: params.inspectionId ?? null,
        uploadId: params.uploadId,
        slot: params.slot,
        contentType: params.contentType,
        sizeBytes: params.sizeBytes,
        sha256: params.sha256,
        phash: params.phash,
        exifDeclared: clobJson(params.exifDeclared),
        declaredQuality: params.declaredQuality,
        status: params.status ?? 'QUEUED',
      },
    )
  }

  /** Transição mock QUEUED → DONE do processamento in-process (worker BullMQ é F4). */
  async markEvidenceDone(tx: OracleTx, params: { id: string; analyzedAt: Date }): Promise<void> {
    await tx.execute(
      `UPDATE FR_EVIDENCE_ASSETS SET STATUS = 'DONE', ANALYZED_AT = :analyzedAt WHERE ID = :id`,
      { analyzedAt: tz(params.analyzedAt), id: params.id },
    )
  }

  /**
   * Falha definitiva após esgotar as tentativas (S-C): grava STATUS='FAILED', o motivo
   * em `ANALYSIS_FAILURE` e incrementa `ANALYSIS_ATTEMPTS`. `attemptedAt` marca o instante
   * da última tentativa; o motivo é truncado no tamanho da coluna (VARCHAR2(500)).
   */
  async markEvidenceFailed(tx: OracleTx, params: { id: string; reason: string; attemptedAt: Date }): Promise<void> {
    await tx.execute(
      `UPDATE FR_EVIDENCE_ASSETS
       SET STATUS = 'FAILED', ANALYSIS_FAILURE = :reason, ANALYZED_AT = :attemptedAt,
           ANALYSIS_ATTEMPTS = ANALYSIS_ATTEMPTS + 1
       WHERE ID = :id`,
      { reason: params.reason.slice(0, 500), attemptedAt: tz(params.attemptedAt), id: params.id },
    )
  }

  /**
   * Registra um registro de idempotência já COMPLETED (sign-upload) ou reserva IN_PROGRESS
   * (chave do fluxo). Semântica `onConflictDoNothing` do Postgres: se a chave já existe,
   * no-op — o caller decide via leitura prévia.
   */
  async recordIdempotencyKey(
    tx: OracleTx,
    params: {
      keyHash: string
      resourceType: string
      resourceId?: string | null
      requestHash: string
      status: string
      responseStatus?: number | null
      responseBody?: unknown
    },
  ): Promise<void> {
    try {
      await tx.execute(
        `INSERT INTO FR_IDEMPOTENCY_KEYS (KEY_HASH, RESOURCE_TYPE, RESOURCE_ID, REQUEST_HASH, STATUS, RESPONSE_STATUS, RESPONSE_BODY)
         VALUES (:keyHash, :resourceType, :resourceId, :requestHash, :status, :responseStatus, :responseBody)`,
        {
          keyHash: params.keyHash,
          resourceType: params.resourceType,
          resourceId: params.resourceId ?? null,
          requestHash: params.requestHash,
          status: params.status,
          responseStatus: params.responseStatus ?? null,
          responseBody: clobJson(params.responseBody ?? null),
        },
      )
    } catch (err) {
      if (isOracleUniqueViolation(err)) return
      throw err
    }
  }

  /** Insere a decisão do revisor (FR_REVIEWER_DECISIONS, append-only). */
  async insertReviewerDecision(
    tx: OracleTx,
    params: {
      id: string
      inspectionId: string
      reviewerId: string
      requestId: string
      decision: string
      comments: string
      evidenceReviewed: unknown
      decisionHash: string
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_REVIEWER_DECISIONS (ID, INSPECTION_ID, REVIEWER_ID, REQUEST_ID, DECISION, COMMENTS, EVIDENCE_REVIEWED, DECISION_HASH)
       VALUES (:id, :inspectionId, :reviewerId, :requestId, :decision, :comments, :evidenceReviewed, :decisionHash)`,
      {
        id: params.id,
        inspectionId: params.inspectionId,
        reviewerId: params.reviewerId,
        requestId: params.requestId,
        decision: params.decision,
        comments: params.comments,
        evidenceReviewed: clobJson(params.evidenceReviewed),
        decisionHash: params.decisionHash,
      },
    )
  }

  /** Transição da vistoria para o estado terminal da decisão (status + completed_at). */
  async transitionInspectionToDecision(
    tx: OracleTx,
    params: { id: string; status: string; completedAt: Date },
  ): Promise<void> {
    await tx.execute(
      `UPDATE FR_INSPECTIONS SET STATUS = :status, COMPLETED_AT = :completedAt WHERE ID = :id`,
      { status: params.status, completedAt: tz(params.completedAt), id: params.id },
    )
  }

  /** occurred_at + 12 meses (C4/D2) — mesmo contrato do seal-service Postgres. */
  private addMonths(date: Date, months: number): Date {
    const d = new Date(date)
    d.setMonth(d.getMonth() + months)
    return d
  }

  /**
   * Emite o Selo Sompo (CPC) na transação única: FR_SEALS ACTIVE + FR_QR_TOKENS + espelho
   * FR_EQUIPMENT (STATUS='APPROVED_SEAL', CURRENT_SEAL_ID). Idempotente: se já existe selo
   * ACTIVE para o equipamento, retorna o vigente com rawToken vazio (mesma semântica do
   * `issueSealForApprovedDecision` Postgres). `valid_until = occurred_at + 12m`.
   */
  async issueSeal(
    tx: OracleTx,
    params: {
      id: string
      inspectionId: string
      reviewerDecisionId: string
      issuedByClerkId: string
      equipmentProfileId?: string | null
    },
  ): Promise<{ sealId: string; status: string; validUntil: Date; rawToken: string }> {
    const inspRows = await tx.execute(
      'SELECT EQUIPMENT_ID, OCCURRED_AT FROM FR_INSPECTIONS WHERE ID = :inspectionId FETCH FIRST 1 ROWS ONLY',
      { inspectionId: params.inspectionId },
      readOptions(),
    )
    const insp = (inspRows.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!insp) throw ApiErrors.notFound('Vistoria não encontrada para emissão do selo', { requestId: params.inspectionId })
    const equipmentId = String(cell(insp, 'EQUIPMENT_ID'))
    const occurredAt = cell(insp, 'OCCURRED_AT') as Date

    const snapRows = await tx.execute(
      'SELECT ID FROM FR_SCORE_SNAPSHOTS WHERE INSPECTION_ID = :inspectionId FETCH FIRST 1 ROWS ONLY',
      { inspectionId: params.inspectionId },
      readOptions(),
    )
    const snap = (snapRows.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!snap) throw ApiErrors.stateConflict('Vistoria sem snapshot — impossível emitir selo')

    const validUntil = this.addMonths(occurredAt, 12)

    // Já existe selo ativo? (invariante seals_one_active) → no-op idempotente.
    const activeRows = await tx.execute(
      'SELECT ID, STATUS, VALID_UNTIL FROM FR_SEALS WHERE EQUIPMENT_ID = :equipmentId AND STATUS = \'ACTIVE\' FETCH FIRST 1 ROWS ONLY',
      { equipmentId },
      readOptions(),
    )
    const active = (activeRows.rows?.[0] ?? undefined) as OracleRow | undefined
    if (active) {
      return {
        sealId: String(cell(active, 'ID')),
        status: 'ACTIVE',
        validUntil: (cell(active, 'VALID_UNTIL') as Date) ?? validUntil,
        rawToken: '',
      }
    }

    // Token opaco (~43 chars base64url). Só o hash persiste.
    const rawToken = randomBytes(32).toString('base64url')
    const tokenHash = createHash('sha256').update(rawToken).digest('hex')
    const sealHash = createHash('sha256')
      .update(`${params.inspectionId}|${String(cell(snap, 'ID'))}|${params.reviewerDecisionId}|${validUntil.toISOString()}`)
      .digest('hex')
    const sealId = params.id
    const emittedAt = new Date()

    // D5 (dev-mode): assina o payload canônico (bytes do seal_hash hex) quando há
    // chave Ed25519 configurada no ambiente; sem chave, SEAL_SIGNATURE fica NULL.
    const sealSignature = this.signing.sign(sealHash)
    const sealSignatureBind = sealSignature ? clobJson(sealSignature) : null

    await tx.execute(
      `INSERT INTO FR_SEALS
         (ID, EQUIPMENT_ID, INSPECTION_ID, SCORE_SNAPSHOT_ID, EQUIPMENT_PROFILE_ID, REVIEWER_DECISION_ID,
          STATUS, EMITTED_AT, VALID_UNTIL, ISSUED_BY, OVERRIDE_BY_HUMAN, TOKEN_HASH, SEAL_HASH, SEAL_SIGNATURE)
       VALUES
         (:id, :equipmentId, :inspectionId, :scoreSnapshotId, :equipmentProfileId, :reviewerDecisionId,
          'ACTIVE', :emittedAt, :validUntil, :issuedBy, 0, :tokenHash, :sealHash, :sealSignature)`,
      {
        id: sealId,
        equipmentId,
        inspectionId: params.inspectionId,
        scoreSnapshotId: String(cell(snap, 'ID')),
        equipmentProfileId: params.equipmentProfileId ?? null,
        reviewerDecisionId: params.reviewerDecisionId,
        emittedAt: tz(emittedAt),
        validUntil: tz(validUntil),
        issuedBy: params.issuedByClerkId,
        tokenHash,
        sealHash,
        sealSignature: sealSignatureBind,
      },
    )
    await tx.execute(
      `INSERT INTO FR_QR_TOKENS (ID, SEAL_ID, TOKEN_HASH, ACTIVE, EXPIRES_AT)
       VALUES (:id, :sealId, :tokenHash, 1, :expiresAt)`,
      { id: this.generateId(), sealId, tokenHash, expiresAt: tz(validUntil) },
    )
    // Espelho derivado: equipment.status + current_seal_id (mesma TX — defog §4.1).
    await tx.execute(
      `UPDATE FR_EQUIPMENT SET STATUS = 'APPROVED_SEAL', CURRENT_SEAL_ID = :sealId WHERE ID = :equipmentId`,
      { sealId, equipmentId },
    )

    return { sealId, status: 'ACTIVE', validUntil, rawToken }
  }

  /** Atribuição de escopo do revisor (FR_SOMPO_ASSIGNMENTS). */
  async createAssignment(
    tx: OracleTx,
    params: {
      id: string
      sompoOrgId: string
      reviewerUserId: string
      scopeType: string
      farmId?: string | null
      equipmentId?: string | null
      portfolioOrgId?: string | null
      status: string
      assignedBy?: string | null
    },
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO FR_SOMPO_ASSIGNMENTS
         (ID, SOMPO_ORG_ID, REVIEWER_USER_ID, SCOPE_TYPE, FARM_ID, EQUIPMENT_ID, PORTFOLIO_ORG_ID, STATUS, ASSIGNED_BY)
       VALUES
         (:id, :sompoOrgId, :reviewerUserId, :scopeType, :farmId, :equipmentId, :portfolioOrgId, :status, :assignedBy)`,
      {
        id: params.id,
        sompoOrgId: params.sompoOrgId,
        reviewerUserId: params.reviewerUserId,
        scopeType: params.scopeType,
        farmId: params.farmId ?? null,
        equipmentId: params.equipmentId ?? null,
        portfolioOrgId: params.portfolioOrgId ?? null,
        status: params.status,
        assignedBy: params.assignedBy ?? null,
      },
    )
  }

  /**
   * Expira um selo ACTIVE → EXPIRED (job dev/sandbox). Em transação única: FR_SEALS.status,
   * FR_QR_TOKENS ativo, espelho FR_EQUIPMENT (SEAL_EXPIRED + current_seal_id NULL). Idempotente:
   * selos já EXPIRED/REVOKED → no-op. Retorna `true` quando a transição real foi aplicada.
   */
  async expireSeal(tx: OracleTx, params: { id: string; at: Date }): Promise<boolean> {
    const rows = await tx.execute(
      'SELECT ID, EQUIPMENT_ID FROM FR_SEALS WHERE ID = :id AND STATUS = \'ACTIVE\' FETCH FIRST 1 ROWS ONLY',
      { id: params.id },
    )
    const seal = (rows.rows?.[0] ?? undefined) as OracleRow | undefined
    if (!seal) return false

    await tx.execute(
      `UPDATE FR_SEALS SET STATUS = 'EXPIRED', REVOKED_AT = :at, REVOKED_BY = 'SYSTEM' WHERE ID = :id AND STATUS = 'ACTIVE'`,
      { at: tz(params.at), id: params.id },
    )
    await tx.execute(
      `UPDATE FR_QR_TOKENS SET ACTIVE = 0, REVOKED_AT = :at WHERE SEAL_ID = :id AND ACTIVE = 1`,
      { at: tz(params.at), id: params.id },
    )
    await tx.execute(
      `UPDATE FR_EQUIPMENT SET STATUS = 'SEAL_EXPIRED', CURRENT_SEAL_ID = NULL WHERE ID = :equipmentId AND CURRENT_SEAL_ID = :id`,
      { equipmentId: String(cell(seal, 'EQUIPMENT_ID')), id: params.id },
    )
    return true
  }

  /** Gera id de linha (uuidv7 — sem dependência de banco). */
  private generateId(): string {
    const b = crypto.getRandomValues(new Uint8Array(16))
    const t = BigInt(Date.now())
    b[0] = Number((t >> 40n) & 0xffn)
    b[1] = Number((t >> 32n) & 0xffn)
    b[2] = Number((t >> 24n) & 0xffn)
    b[3] = Number((t >> 16n) & 0xffn)
    b[4] = Number((t >> 8n) & 0xffn)
    b[5] = Number(t & 0xffn)
    b[6] = (b[6] & 0x0f) | 0x70
    b[8] = (b[8] & 0x3f) | 0x80
    const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
  }
}

/**
 * Executa uma mutação de forma idempotente pela `Idempotency-Key`, no Oracle.
 *
 * Em três fases, cada uma com a própria conexão (evita segurar uma conexão do pool
 * — poolMax=4 — ociosa enquanto o work abre outra, o que causaria auto-deadlock):
 *
 * 1. Lê a chave; se `IN_PROGRESS` expirado (24h), reivindica (DELETE) e segue.
 *    Reserva `IN_PROGRESS` (commitada). Corrida no INSERT → recurse com cap.
 * 2. Roda `work` (self-transactional — abre a própria conexão).
 * 3. Marca `COMPLETED` com status/corpo (commitada).
 *
 * - Chave COMPLETED + mesmo request_hash → replay do corpo (status 200).
 * - Chave COMPLETED + request_hash diferente → 409.
 * - Chave IN_PROGRESS não expirada → 409 (aguarde o término).
 * - Work falhou → chave fica IN_PROGRESS até expirar (mesma semântica do Postgres).
 */
export async function runIdempotentOracle<R>(
  connectionFactory: OracleWriteConnectionFactory,
  opts: RunIdempotentOracleOptions<R>,
): Promise<RunIdempotentOracleResult<R>> {
  return runIdempotentOracleDepth(connectionFactory, opts, 0)
}

/** Máximo de reentradas por corrida de reserva — evita recursão sem limite. */
const IDEMPOTENCY_MAX_RETRY_DEPTH = 5

async function runIdempotentOracleDepth<R>(
  connectionFactory: OracleWriteConnectionFactory,
  opts: RunIdempotentOracleOptions<R>,
  depth: number,
): Promise<RunIdempotentOracleResult<R>> {
  const keyHash = hashKey(opts.key)
  if (depth > IDEMPOTENCY_MAX_RETRY_DEPTH) {
    throw ApiErrors.idempotencyConflict(
      'Concorrência excessiva ao reservar a Idempotency-Key',
      [{ field: 'idempotencyKey', issue: 'várias corridas seguidas — tente novamente' }],
    )
  }

  // Fase 1: leitura + reserva (conexão própria, commitada).
  const reserveConnection = await connectionFactory()
  try {
    const existingRows = await reserveConnection.execute(
      `SELECT KEY_HASH, REQUEST_HASH, STATUS, RESPONSE_STATUS, RESPONSE_BODY, EXPIRES_AT
       FROM FR_IDEMPOTENCY_KEYS WHERE KEY_HASH = :keyHash FETCH FIRST 1 ROWS ONLY`,
      { keyHash },
      readOptions(),
    )
    const existing = (existingRows.rows?.[0] ?? undefined) as OracleRow | undefined

    if (existing) {
      const status = String(cell(existing, 'STATUS') ?? '')
      const expiresAt = cell(existing, 'EXPIRES_AT')
      const expired = expiresAt != null && new Date(String(expiresAt)).getTime() <= Date.now()

      // Chave presa (work nunca completou / morreu no meio): reivindica após expirar.
      if (status === 'IN_PROGRESS' && expired) {
        await reserveConnection.execute('DELETE FROM FR_IDEMPOTENCY_KEYS WHERE KEY_HASH = :keyHash', { keyHash }, { autoCommit: true })
      } else {
        const requestHash = String(cell(existing, 'REQUEST_HASH') ?? '')
        if (requestHash !== opts.requestHash) {
          throw ApiErrors.idempotencyConflict(
            'Mesma Idempotency-Key com corpo diferente',
            [{ field: 'idempotencyKey', issue: 'o corpo diverge da primeira requisição com esta chave' }],
          )
        }
        const responseBody = cell(existing, 'RESPONSE_BODY')
        if (status === 'COMPLETED' && responseBody != null) {
          return {
            status: Number(cell(existing, 'RESPONSE_STATUS') ?? 200),
            body: typeof responseBody === 'string' ? (JSON.parse(responseBody) as R) : (responseBody as R),
            replay: true,
          }
        }
        throw ApiErrors.idempotencyConflict(
          'Requisição já em processamento com esta Idempotency-Key',
          [{ field: 'idempotencyKey', issue: 'chave IN_PROGRESS — aguarde e repita (ou use outra chave)' }],
        )
      }
    }

    // Reserva a chave; corrida → outra requisição reservou primeiro (recurse com cap).
    try {
      await reserveConnection.execute(
        `INSERT INTO FR_IDEMPOTENCY_KEYS (KEY_HASH, RESOURCE_TYPE, REQUEST_HASH, STATUS)
         VALUES (:keyHash, :resourceType, :requestHash, 'IN_PROGRESS')`,
        { keyHash, resourceType: opts.resourceType, requestHash: opts.requestHash },
        { autoCommit: true },
      )
    } catch (err) {
      if (isOracleUniqueViolation(err)) return runIdempotentOracleDepth(connectionFactory, opts, depth + 1)
      throw err
    }
  } finally {
    try {
      await reserveConnection.close()
    } catch {
      // close best-effort.
    }
  }

  // Fase 2: work self-transactional (abre a própria conexão — sem deadlock de pool).
  const outcome = await opts.work()

  // Fase 3: marca COMPLETED (conexão própria, commitada).
  const completeConnection = await connectionFactory()
  try {
    await completeConnection.execute(
      `UPDATE FR_IDEMPOTENCY_KEYS
       SET STATUS = 'COMPLETED', RESPONSE_STATUS = :status, RESPONSE_BODY = :body
       WHERE KEY_HASH = :keyHash`,
      { status: outcome.status, body: clobJson(outcome.body), keyHash },
      { autoCommit: true },
    )
  } finally {
    try {
      await completeConnection.close()
    } catch {
      // close best-effort.
    }
  }

  return { status: outcome.status, body: outcome.body, replay: false }
}
