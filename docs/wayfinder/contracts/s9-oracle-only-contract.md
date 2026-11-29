# CONTRATO DE REMOÇÃO INTEGRAL DO POSTGRES — Sompo Field Risk (slice S3.1 / GH #30, ADR-0005)

> Branch auditada: `feat/s9-oracle-only` (HEAD = `origin/main` @ `6bc8ef8`). Nenhum arquivo foi modificado (git status limpo para arquivos rastreados; apenas entradas untracked pré-existentes `assignment/__pycache__/`, `convert_favicon.py`, `design-qa.md`, `docs/fiap-sprint3/`, `fiap-sprint3-cloud.json`, `output/`, `server/tmp-live-replay.ts`, `tmp/`).

**Resumo executivo**: o Postgres hoje é apenas o *default* (`APP_DB_PROVIDER`) e a origem de uma fotografia de dados de demonstração. Todas as rotas operacionais já possuem ramo Oracle (via `OracleAppReader`/`OracleAppStore`), mas **6 mutações seguem bloqueadas** em modo Oracle (`oracleMutationUnavailable`) e **2 bibliotecas** (`pg`, `drizzle-orm`) sustentam o caminho legado. O corte é viável em 5 fatias.

---

## (a) INVENTÁRIO DEFINITIVO — arquivos de runtime `server/src` (exclui `db/fixtures`, `*.test.ts`, `db/oracle`)

### (i) Reescrever para Oracle

| # | Arquivo | Operação Postgres (âncora) | Par Oracle hoje | Classificação |
|---|---------|---------------------------|-----------------|---------------|
| 1 | `server/src/routes/inspections.ts` | POST/GET/GET:id — branch PG `inspections.ts:183-232`, `268-288`, `296-332` (insert inspection+checklist+evidência via `loadInspectionFull` `49-74`) | branch Oracle completo `100-181`, `249-265`, `314-330` (via `runInspectionPipelineOracle` `pipeline-oracle.ts:129`) | **Reescrever**: manter só o ramo Oracle; apagar imports drizzle/`getDb`/`pipeline.ts` |
| 2 | `server/src/routes/reviewer.ts` | GET portfolio PG `82-182`; POST /decisions `220-282` (insert `reviewerDecisions` + transição status + `issueSealForApprovedDecision` + recompute); POST /assignments `297-332` (insert `sompoAccessAssignments`) | GET portfolio Oracle `53-81`; **POST /decisions e /assignments BLOQUEADOS** (`reviewer.ts:206`, `:295` via `oracleMutationUnavailable`) | **Reescrever + portar**: criar `insertReviewerDecision`, `issueSealOracle`, `createAssignment` no store (lacuna b2/b3) |
| 3 | `server/src/routes/seals.ts` | POST /:id/revoke PG `78-114` (`seal-service.revokeSeal` + `writeAuditLog`) | Oracle `37-75` (`store.revokeSeal` + `store.writeAudit`) | **Reescrever**: manter só Oracle |
| 4 | `server/src/routes/admin.ts` | 10 handlers com branch PG `82,152,219,297,379,463,579,696,787,868,932` (overview, logs, reprocess, orgs CRUD, users, seals, reset) | branches Oracle `66,120,194,251,356,436,527,651,764,838,923` (todos via reader/store) | **Reescrever**: manter só Oracle |
| 5 | `server/src/routes/evidence.ts` | GET access PG `231-250`; **POST /sign-upload e /confirm BLOQUEADOS** (`evidence.ts:55`, `:138`) — insert `idempotencyKeys` + `evidenceAssets` (`111-119`, `184-207`) | GET Oracle `218-230` | **Reescrever + portar**: criar `insertEvidenceAsset` + escrita `FR_IDEMPOTENCY_KEYS` (lacuna b1) |
| 6 | `server/src/routes/dossier.ts` | GET /public/dossiers PG `146-208` + `logAccess` PG `49-62` | Oracle `80-143` + `writeDossierAccessLog` | **Reescrever**: manter só Oracle |
| 7 | `server/src/routes/farms.ts` | GET / PG `69-77`; **POST / BLOQUEADO** (`farms.ts:88`) — `resolveUserFarmOrg` PG `23-53`, insert `farms` `93-108` | GET Oracle `63-67`; `store.createFarm` **existe** (`oracle-app-store.ts:388`) | **Reescrever + portar**: desbloquear POST usando `createFarm` + `resolveUserFarmOrgOracle` |
| 8 | `server/src/routes/equipment.ts` | GET/list/detail/inspections/profile PG `87-117`, `175-182`, `200-206`, `231-247`, `354-366`; **POST / BLOQUEADO** (`equipment.ts:128`) — `assertOrgAdmin` PG `38-56` | branches Oracle `73-85`, `167-173`, `193-198`, `220-228`, `345-352`; `store.createEquipment` **existe** (`oracle-app-store.ts:406`) | **Reescrever + portar**: desbloquear POST usando `createEquipment` + `assertOrgAdminOracle` |
| 9 | `server/src/routes/analytics.ts` | 7 handlers com branch PG `205,285,449,525,588,709,864` (calendar, summary, evolution, expiring, portfolio) | branches Oracle `191,251,405,511,573,653,794` | **Reescrever**: manter só Oracle |
| 10 | `server/src/routes/webhooks.ts` | upsert/delete user PG `98-107`, `120-121` (insert/update `users`) | Oracle `92-97`, `115-119` (`store.upsertUser`/`deactivateUser`) | **Reescrever**: manter só Oracle |
| 11 | `server/src/middleware/resolveContext.ts` | `resolveUser`/`resolveFarmIds`/`resolveReviewerScope`/`expandReviewerFarmIds` PG `53-111` (users/memberships/farms/assignments/equipment) | `resolveOracle` `166-209` (reader `resolveUser`/`listReviewerScope`/`listFieldAssignments`/`listFarmIdsByOrganizations`) | **Reescrever**: manter só `resolveOracle`; apagar imports drizzle |
| 12 | `server/src/lib/seal-service.ts` | `issueSealForApprovedDecision` `46-101`, `revokeSeal` `136-207`, `runSealExpiryJob` `249-288` (transações PG) | `store.revokeSeal` existe (`oracle-app-store.ts:732`); **issueSeal e expiry NÃO têm par** | **Reescrever/portar**: mover emissão para o store; criar job de expiração Oracle (lacuna b2/b6) |
| 13 | `server/src/lib/audit.ts` | `writeAuditLog` `19-28` (insert `auditLog`) | Oracle usa `store.writeAudit` inline (`oracle-app-store.ts:708`, tabela `FR_AUDIT_LOG`) | **Apagar** (callers só em branches PG: `seals.ts:103`, `admin.ts` PG; `oracle-app-store.ts:300` importa só o *tipo* `WriteAuditParams`) |
| 14 | `server/src/lib/idempotency.ts` | `runIdempotent` `60-115` (insert/select/update `idempotencyKeys`) | `runIdempotentOracle` (`oracle-app-store.ts:1416`) + `FR_IDEMPOTENCY_KEYS` | **Apagar a parte PG**; preservar helpers puros `getIdempotencyKey`/`hashBody`/`hashKey` (`idempotency.ts:27`, `crypto.ts`) usados por `operations.ts:28`, `evidence.ts:22`, `reviewer.ts:30` |
| 15 | `server/src/lib/pipeline.ts` | pipeline completo PG `438-663` (insert inspections/checklist/gemini/snapshot, recompute, tx drizzle) | `pipeline-oracle.ts:129` — espelho funcional idêntico (anti-fraude `deriveAntiFraudFacts` é igual nos dois: `pipeline.ts:147` vs `pipeline-oracle.ts:103`) | **Apagar** (após F2) |
| 16 | `server/src/jobs/expireSeals.ts` | runner via `getDb`/`runSealExpiryJob` `14-27` | — | **Reescrever/portar**: runner Oracle (ou apagar se decisão de drop do job dev) |
| 17 | `server/src/routes/operations.ts` | — (Oracle-only) | importa só `uuidv7` de `../lib/db` (`operations.ts:29`) | **Neutralizar import** |
| 18 | `server/src/routes/context.ts` | — (Oracle-only) | importa só `uuidv7` de `../lib/db` (`context.ts:24`) | **Neutralizar import** |
| 19 | `server/src/routes/geofence.ts` | — (Oracle-only) | importa só `uuidv7` de `../lib/db` (`geofence.ts:22`) | **Neutralizar import** |
| 20 | `server/src/routes/alerts.ts` | — (Oracle-only, sem import de db) | — | **Intocado** |
| 21 | `server/src/lib/serialize.ts` | importa objetos de tabela de `../lib/db` `28-40` **só para `$inferSelect`** (`42-50`) | row types Oracle existem em `oracle-app-reader.ts` (`OracleEquipmentRow`, `OracleInspectionRow` etc.) | **Neutralizar (só-tipo)**: trocar por tipos explícitos ou tipos do reader |

### (ii) Apagar (morto após o corte)

- `server/src/lib/db.ts` — o cliente em si (`drizzle-orm/node-postgres` + `Pool` + re-export de `db/schema`; `db.ts:11-17`). **Atenção**: também re-exporta `uuidv7` (definido em `db/schema.ts:84`) — é a única dependência de `db/schema` de rotas Oracle-only (`operations.ts:29`, `context.ts:24`, `geofence.ts:22`, `alerts.ts` não usa). **`uuidv7` precisa de um novo lar neutro** (ex.: `server/src/lib/uuid.ts`) antes de apagar.
- `server/src/lib/audit.ts` (ver item 13).
- `server/src/lib/pipeline.ts` (ver item 15).
- `server/src/lib/idempotency.ts` — só a parte `runIdempotent`/import de `idempotencyKeys`; os helpers puros migram para `crypto.ts`/um novo `lib/idempotency-shared.ts`.
- `server/src/lib/seal-service.ts` — após portar issueSeal/expiry para o store.
- `server/db/schema.ts` — schema Drizzle Postgres (19 tabelas, `schema.ts:103-747`) + `uuidv7` (`84`).
- `server/db/migrations/` — `0000_watery_may_parker.sql`, `0001_allow_evidence_inspection_link.sql`, `0002_shiny_excalibur.sql`, `0003_odd_albert_cleary.sql`, `meta/`.
- `server/db/seed.ts` — seed do catálogo PG via `getDb` (`seed.ts:16-27`).
- `server/db/fixtures/demo/load.ts` — loader PG (`load.ts:26-47`, inserts em todas as tabelas; `AnyPgTable` `175`).
- `server/db/fixtures/demo/reconcile-canonical-operator.ts` — reconciliação PG (`reconcile...:19-29`).
- `server/drizzle.config.ts` — config do drizzle-kit (dialect postgresql, `schema: ./db/schema.ts`).
- `server/smoke.ts` — smoke PG (drizzle + Pool + tabelas, `smoke.ts:23-40`, `131`).
- `server/src/routes/dev-storage.ts`, `routes/valuation.ts`, `lib/portfolio-overview.ts`, `lib/inspection-history-scope.ts`, `lib/s3.ts`, `lib/rateLimit.ts`, `lib/validation.ts` — **puros**, sem dependência de banco (confirmado); ficam.

### (iii) Fixtures/scripts npm

- `server/package.json` scripts a remover: `db:generate` (`drizzle-kit generate`), `db:migrate` (`drizzle-kit migrate`), `db:seed`, `db:fixture`, `db:fixture:audit`, `db:fixture:reconcile`, `db:studio`, `typecheck:db` (tsconfig.db aponta `db/`).
- Scripts a manter (Oracle): `db:oracle:migrate` (`db/oracle/migrate.ts`), `db:oracle:versions` (`db/oracle/migrate-versions.ts`), `db:oracle:check` (`db/oracle/check.ts`), `db:oracle:app-check` (`db/oracle/app-check.ts`); `db:expire-seals` (a portar).
- **Deps npm a remover** (`server/package.json`): `pg`, `drizzle-orm` (dependencies); `drizzle-kit`, `@types/pg` (devDependencies). Manter `oracledb` + `@types/oracledb`.
- `server/db/oracle/migrate.ts` — carregador **Postgres→Oracle** usa `Client` de `pg` (`migrate.ts:15`, `224`). É a única ferramenta de carga do snapshot (MIGRATION_VERSION `2026-08-25-fr-app-v2`, `migrate.ts:33`). **Manter até o cutover de dados; depois apagar** (era o único consumidor de `pg` no fluxo de tooling). `db/oracle/schema.ts` também contém a tabela de mapeamento `POSTGRES_TO_ORACLE_TABLES` (`schema.ts:532-553`) usada só por esse loader — decisão do dono (seção 6).

---

## (b) LACUNAS DE PARIDADE ORACLE

Tabelas FR_* existentes (todas já criadas): `FR_USERS`, `FR_ORGANIZATIONS`, `FR_CHECKLIST_CATALOG`, `FR_ORG_MEMBERSHIPS`, `FR_FARMS`, `FR_EQUIPMENT`, `FR_INSPECTIONS`, `FR_INSPECTION_CHECKLIST`, `FR_EVIDENCE_ASSETS`, `FR_GEMINI_ANALYSES`, `FR_SCORE_SNAPSHOTS`, `FR_EQUIPMENT_PROFILES`, `FR_REVIEWER_DECISIONS`, `FR_SEALS`, `FR_QR_TOKENS`, `FR_DOSSIER_ACCESS_LOGS`, `FR_AUDIT_LOG`, `FR_IDEMPOTENCY_KEYS`, `FR_SOMPO_ASSIGNMENTS`, `FR_WEBHOOK_EVENTS` (`db/oracle/schema.ts:15-369`) + domínio de operação v4, clima/hídrico v5, alertas/crosswalk v6, geofence v7, `CROP_TYPE` v8 (`migrations.ts:31-278`).

| # | Lacuna | Operação PG sem par Oracle | Implementação Oracle necessária (binds/tabela) |
|---|--------|---------------------------|-----------------------------------------------|
| b1 | **Upload de evidência** (`evidence.ts:55,138` bloqueados) | insert `idempotencyKeys` (reserva/replay, `evidence.ts:111-119`) + insert `evidenceAssets` com `phash` mock determinístico (`evidence.ts:183-207`) | `OracleAppStore.insertEvidenceAsset(tx, {id, inspectionId, uploadId, slot, contentType, sizeBytes, sha256, phash, exifDeclared, declaredQuality})` → `INSERT INTO FR_EVIDENCE_ASSETS` (`schema.ts:147-159`); `OracleAppStore.reserveIdempotencyKey(tx, {...})`/`completeIdempotencyKey` → `FR_IDEMPOTENCY_KEYS` (`schema.ts:329-341`, campos KEY_HASH/RESOURCE_TYPE/REQUEST_HASH/STATUS/RESPONSE_STATUS/RESPONSE_BODY). Replay sign-upload precisa de `runIdempotentOracle` (já existe, `oracle-app-store.ts:1416`). |
| b2 | **Decisão do revisor + emissão de selo** (`reviewer.ts:206` bloqueado) | insert `reviewerDecisions` + transição `inspections.status` + `issueSealForApprovedDecision` (`reviewer.ts:245-273`; `seal-service.ts:46-101`) | `OracleAppStore.insertReviewerDecision(tx, {inspectionId, reviewerId, requestId, decision, comments, evidenceReviewed, decisionHash})` → `FR_REVIEWER_DECISIONS` (`schema.ts:251-263`, `DECISION_HASH` sha256 igual `reviewer.ts:241-243`); `OracleAppStore.issueSeal(tx, {inspectionId, scoreSnapshotId, equipmentId, equipmentProfileId, reviewerDecisionId, issuedByClerkId})` → `FR_SEALS` (token_hash=sha256 de 32B base64url, `sealHash`, `valid_until = occurred_at + 12m`, `status='ACTIVE'`) + `FR_QR_TOKENS` + espelho `FR_EQUIPMENT.STATUS='APPROVED_SEAL'/CURRENT_SEAL_ID` (mesma semântica `seal-service.ts:56-97`; constraint `FR_SEALS_EQUIP_SNAPSHOT_UQ` `schema.ts:463`, `FR_SEAL_ACTIVE_UQ`). Escopo/consistência igual ao PG. |
| b3 | **Assignments do revisor** (`reviewer.ts:295` bloqueado) | insert `sompoAccessAssignments` (`reviewer.ts:319-332`) | `OracleAppStore.createAssignment(tx, {id, sompoOrgId, reviewerUserId, scopeType, farmId, equipmentId, portfolioOrgId, status, assignedBy})` → `FR_SOMPO_ASSIGNMENTS` (`schema.ts:343-356`; CHECKs de coerência `FR_ASSIGN_SCOPE_CK`/`FR_ASSIGN_COHERENCE_CK` `schema.ts:458-460`; unique ativo `FR_ASSIGN_ACTIVE_UQ` `schema.ts:472`). Guarda OWNER não se aplica aqui; valida reviewer SOMPO via `reader.getUserByClerkId` + org SOMPO via `reader.listOrganizations({type:'SOMPO'})`. |
| b4 | **Criação de fazenda** (`farms.ts:88` bloqueado) | `resolveUserFarmOrg` PG `23-53` + insert `farms` `93-108` | `store.createFarm` já existe (`oracle-app-store.ts:388`). Faltam: `resolveUserFarmOrgOracle` — org tipo FARM das `ctx.orgIds` via `reader.listOrganizations({})`/`getOrganization` e membership OWNER/ADMIN via `reader.getMembershipByOrgAndUser` (`oracle-app-reader.ts:1353`). |
| b5 | **Criação de equipamento** (`equipment.ts:128` bloqueado) | `assertOrgAdmin` PG `38-56` + insert `equipment` `141-156` | `store.createEquipment` já existe (`oracle-app-store.ts:406`, serial UNIQUE). Faltam: `assertOrgAdminOracle` via `reader.getMembershipByOrgAndUser` + org da farm via `reader.getFarm` (`oracle-app-reader.ts:641`). |
| b6 | **Expiração de selos (job dev)** (`expireSeals.ts:22`; `seal-service.ts:249-288`) | SELECT seals ACTIVE + transição ACTIVE→EXPIRED + QR + espelho | `OracleAppStore.expireSeal(tx, {id, at})` → UPDATE `FR_SEALS SET STATUS='EXPIRED', REVOKED_AT, REVOKED_BY='SYSTEM' WHERE STATUS='ACTIVE'` + `FR_QR_TOKENS ACTIVE=0` + `FR_EQUIPMENT SEAL_EXPIRED/CURRENT_SEAL_ID=NULL` (espelho de `oracle-app-store.ts:732-787` para REVOKED). Runner `jobs/expireSeals.ts` refatorado para Oracle. |
| b7 | **Webhook events** (menor) | tabela `FR_WEBHOOK_EVENTS` existe (`schema.ts:358-368`) mas **nunca escrita** | opcional: `OracleAppStore.writeWebhookEvent(tx, {handler, eventId, payload, status})` para paridade de trilho de ingestão (S04). Decisão do dono. |

**Conferências pedidas explicitamente**:
- **Audit log**: `FR_AUDIT_LOG` **existe** (`schema.ts:315-327`, append-only `FR_AUDIT_APPEND_TRG` `schema.ts:502`). Escrita paritária via `store.writeAudit` (`oracle-app-store.ts:708`); leitura via `reader.listAuditLogs` (`oracle-app-reader.ts:1143`, usado em `admin.ts:123`). **Sem lacuna**.
- **Idempotência**: `runIdempotent` (PG) usado em `reviewer.ts:223` e `evidence.ts` (bloqueado); `runIdempotentOracle` (`oracle-app-store.ts:1416-1490`, retry/replay/conflict sobre `FR_IDEMPOTENCY_KEYS`) usado em `operations.ts:325,379`. Após portar b1/b2, só `runIdempotentOracle` permanece.
- **Seal-service**: leitura de selos Oracle completa (`reader.getSeal` `1081`, `getQrTokenByHash` `1086`, `listSealsWithEquipment` `1275`, `listActiveSeals` `1378`); **escrita de emissão inexistente** → b2. Revogação já portada (`store.revokeSeal` `732`).
- **resolveContext**: Oracle já lê users/memberships/farms/assignments (`resolveOracle` `resolveContext.ts:166-209` via reader `565-595`); o ramo PG **continua default** porque `getAppStorageProvider()` default é `postgres` (`app-storage.ts:14`).
- **pipeline legado × oracle**: funcionalmente idênticos (validações, `deriveAntiFraudFacts`, motor Gemini, snapshot, recompute). **Anti-fraude phash é mock**: em `evidence.ts:183` (`mock-phash-…`); o veredito `PHASH_DUPLICATE` do guardião não consulta o banco — só os fatos de sidecar (`serial`/`gps`) alimentam `deriveAntiFraudFacts` (`pipeline-oracle.ts:103-123`). **Divergência checklist×visão** é decisão do Gemini (`formatB.divergence`, `pipeline-oracle.ts:291-293`), não do backend — igual nos dois. Portanto `pipeline.ts` é descartável após b1.

---

## (3) MIGRATIONS E SCHEMA

**Aplicado hoje** (`FR_SCHEMA_MIGRATIONS`):
- `2026-08-25-fr-app-v2` — carga do snapshot (via `db/oracle/migrate.ts:33`).
- `2026-08-27-fr-app-v3` — `FR_USERS_ROLE_CK` aceita FIELD_OPERATOR (`migrations.ts:31-47`).
- `2026-08-27-fr-app-v4` — domínio de operação: `FR_FIELD_ASSIGNMENTS`, `FR_OPERATIONS`, `FR_OPERATION_EVENTS`, `FR_METER_READINGS` + índices (`migrations.ts:49-118`).
- `2026-08-27-fr-app-v5` — `FR_WEATHER_SNAPSHOTS`, `FR_HYDRIC_SNAPSHOTS` (`migrations.ts:120-166`).
- `2026-08-27-fr-app-v6` — `FR_EQUIPMENT_CROSSWALK`, `FR_OPERATIONAL_ALERTS`, `FR_ALERT_EVENTS` (`migrations.ts:168-225`).
- `2026-08-27-fr-app-v7` — `FR_GEOFENCES`, `FR_LOCATION_EVALUATIONS` (`migrations.ts:227-265`).
- `2026-08-31-fr-app-v8` — `FR_FARMS.CROP_TYPE` (`migrations.ts:267-278`).

**O que o corte precisa adicionar (especificação — NÃO executar)**:
1. **Nenhuma tabela FR_* nova** é necessária para a remoção do Postgres: auditoria, idempotência, selos, QR, decisões, assignments e evidências já têm tabelas.
2. **Seed Oracle do catálogo** (opcional): se o corte dispensar o loader `migrate.ts`, um `FR_CHECKLIST_CATALOG` precisa ser populado com os 8 itens canônicos (fonte `checklistItemsCatalogSeed`, hoje em `db/schema.ts` e consumido por `db/fixtures/demo/build.ts:11`). Sugestão: step `2026-09-xx-fr-app-v9` com `MERGE` idempotente nos 8 `ITEM_CODE` (LABEL_PT/AXIS/IS_CRITICAL_FAILURE/WEIGHT/SORT_ORDER).
3. **`FR_WEBHOOK_EVENTS`** (b7): step opcional apenas se o dono adotar a escrita; a tabela já existe.
4. **Hash-chain no Oracle**: a cadeia é calculada **no app** (`rowHash`/`prevHash` via motor e `store.insertScoreSnapshot`, `oracle-app-store.ts:929`; colunas `ROW_HASH`/`PREV_HASH` em `FR_SCORE_SNAPSHOTS` `schema.ts:212-213` e `FR_EQUIPMENT_PROFILES` `schema.ts:244-245`). Os triggers append-only já estão aplicados (`ORACLE_APP_TRIGGERS`, `schema.ts:476-530`). **Não há trigger de hash-chain no banco** — decisão do dono se deve existir ou se a cadeia fica como está (paridade com PG, que também calcula no app).
5. **Remoção**: após F4 não há migrações Postgres; `db/oracle/migrations.ts` + `migrate-versions.ts` permanecem como o único caminho de evolução de schema.

---

## (4) PLANO DE CORTE EM FATIAS

**F1 — Flip default + fumaça**
- `app-storage.ts:14`: default `APP_DB_PROVIDER` → `'oracle'` (manter aceitar `'postgres'` como chave explícita, ver decisão D1). Remover `oracleMutationUnavailable` de rotas ainda bloqueadas só em F2.
- Aceite: `GET /api/health/oracle` → `oracle:'ok'`, `appSchemaTables >= 20` (`app.ts:122-154`); app sobe sem `DATABASE_URL`; `bun run db:oracle:app-check` verde (`app-check.ts`).

**F2 — Portar lógica faltante (b1–b6)**
- `OracleAppStore`: `insertEvidenceAsset`, `reserveIdempotencyKey`/`completeIdempotencyKey`, `insertReviewerDecision`, `issueSeal`, `createAssignment`, `expireSeal` (+ opcional `writeWebhookEvent`). Reader: nada novo (métodos já existem).
- Desbloquear `evidence.ts:55,138`, `reviewer.ts:206,295`, `farms.ts:88`, `equipment.ts:128` (com `resolveUserFarmOrgOracle`/`assertOrgAdminOracle`); portar `jobs/expireSeals.ts`.
- Mover `uuidv7` (`db/schema.ts:84`) para `server/src/lib/uuid.ts` e trocar os imports de `operations.ts:29`, `context.ts:24`, `geofence.ts:22`, `inspections.ts:33`, `reviewer.ts:16`, etc.
- Aceite: fluxo E2E Oracle — upload→confirm→vistoria→decisão→selo→dossiê—funciona **sem** Postgres.

**F3 — Remover imports/rotas mortas**
- Apagar `pipeline.ts`, `audit.ts` (parte PG de `idempotency.ts`), `seal-service.ts`; reescrever `resolveContext.ts` (só `resolveOracle`) e `serialize.ts` (tipos explícitos/Oracle); podar todos os branches `isOracleAppStorage()` para o caminho Oracle (rotas 1–10 da tabela).
- Aceite: `typecheck` verde; `rg -l "getDb\(\)" server/src` → vazio (exceto nada).

**F4 — Remover schema/migrations/fixtures/scripts/deps**
- Apagar `server/db/schema.ts`, `server/db/migrations/`, `server/db/seed.ts`, `server/db/fixtures/demo/load.ts`, `reconcile-canonical-operator.ts`, `server/drizzle.config.ts`, `server/smoke.ts`, `server/src/lib/db.ts`; remover scripts `db:*` PG e deps `pg`, `drizzle-orm`, `drizzle-kit`, `@types/pg`. `migrate.ts` (usa `pg`) só após o snapshot final (decisão D2).
- Aceite: `bun install` limpo; `bun run typecheck` verde; boot sem `DATABASE_URL` e sem `pg` instalado.

**F5 — Suíte + typecheck + build**
- `vitest run` (testes existentes: `oracle-app-store.test.ts`, `oracle-app-reader.test.ts`, `db-oracle-migrations.test.ts`, `oracle-schema.test.ts` + unitários puros), `tsc -p tsconfig.json --noEmit`, `tsc -p tsconfig.json` (build).
- Aceite: suíte verde; build `dist/` limpa; `smoke` (se mantido) portado para Oracle.

**Arquivos a deletar (paths exatos)** — resumo da fatia F4: `server/src/lib/db.ts`, `server/src/lib/pipeline.ts`, `server/src/lib/audit.ts`, `server/src/lib/seal-service.ts`, `server/src/lib/idempotency.ts` (substituído por helpers em `crypto.ts`/novo), `server/db/schema.ts`, `server/db/seed.ts`, `server/db/migrations/`, `server/db/fixtures/demo/load.ts`, `server/db/fixtures/demo/reconcile-canonical-operator.ts`, `server/drizzle.config.ts`, `server/smoke.ts`, `server/tsconfig.db.json` (se órfão), e após cutover `server/db/oracle/migrate.ts`. Deps: `pg`, `drizzle-orm`, `drizzle-kit`, `@types/pg`.

---

## (5) RISCOS E ROLLBACK

- **Cutover data**: após F4, `migrate.ts` (única carga PG→Oracle) some — qualquer ambiente novo depende de `db:oracle:versions` + seed Oracle. **Migrar/congelar o snapshot antes**.
- **Healthchecks**: monitorar `GET /api/health/oracle` (`app.ts:122` — `appSchemaTables`, `telemetrySchemaReachable`) e `bun run db:oracle:app-check` (escopo por identidade + contagens; falha se algum `clerk_id` ativo não resolver ou vazar escopo).
- **Maior risco funcional**: b1 (evidência) e b2 (decisão/selo) — se não portadas, o app Oracle-first **não consegue**: subir fotos nem emitir selos (fluxo real de campo e revenda). Hoje o demo só funciona porque os dados vieram do snapshot PG. F2 é obrigatório antes do F4.
- **Rollback ensaiado**: reverter por fatia (PR por fatia em `feat/s9-oracle-only`); manter `DATABASE_URL`/Postgres no `.env.local` e o valor `'postgres'` de `APP_DB_PROVIDER` ativo até F5 concluir; `git revert` de cada fatia é limpo (mudanças são remoções/localizadas).
- **NÃO pode ser removido sem decisão do dono**: (1) `server/db/oracle/migrate.ts` (depende de `pg`; é o único loader do snapshot); (2) dataset demo `server/db/fixtures/demo/*.json` + helpers puros (`ids.ts`, `derive.ts`, `derive-profiles.ts`, `derived-state.ts`, `seal-fixture.ts`) — reutilizáveis para um futuro `load-oracle.ts`; (3) a chave `'postgres'` de `APP_DB_PROVIDER` (D1); (4) `smoke.ts` se usado por CI.

---

## (6) DECISÕES PARA O DONO

1. **`APP_DB_PROVIDER`**: manter como fallback (default `oracle`, chave `'postgres'` aceita para rollback) ou remover a variável e o enum inteiro? Recomendação: manter a variável até F5, remover o valor `'postgres'` só depois.
2. **`db/oracle/migrate.ts`** (dependência de `pg`): manter como ferramenta one-shot de carga do snapshot até o fim do cutover ou já descartar e exigir seed Oracle? Se descartar, o catálogo `FR_CHECKLIST_CATALOG` (8 itens) precisa de step de seed (v9) — decidir.
3. **Fixtures demo**: apagar `load.ts`/`reconcile` PG e construir `load-oracle.ts` (reaproveitando `ids/derive/build`) ou abandonar fixture de dados e usar só o snapshot migrado?
4. **`server/db/schema.ts` + `serialize.ts`**: apagar de vez (tipos Oracle explícitos) ou manter um schema de *tipos* só para `$inferSelect` (implica manter `drizzle-orm` como dep) — recomendado: apagar e usar tipos do `oracle-app-reader`.
5. **`uuidv7`**: confirmar o novo lar (`server/src/lib/uuid.ts`) — as rotas Oracle-only (`operations`, `context`, `geofence`) importam de `lib/db` hoje.
6. **Job de expiração** (`db:expire-seals`): portar para Oracle (recomendado, F2/b6) ou descontinuar o job dev?
7. **Compatibilidade de testes**: os testes atuais que exercitam o caminho PG (`smoke.ts`, e quaisquer `*.test.ts` que façam `getDb()`) — portar para Oracle ou deletar? (Fora do escopo deste inventário, que exclui `*.test.ts`.)
8. **`FR_WEBHOOK_EVENTS`** (b7): adotar a escrita de eventos de webhook no Oracle (paridade S04) ou manter a tabela órfã?
9. **Hash-chain**: manter a cadeia calculada no app (paridade PG) ou adicionar trigger/constraint de hash-chain no Oracle (esforço extra)?

---

**Arquivos-chave lidos para auditar**: `server/src/lib/{app-storage,db,oracle,oracle-transaction,oracle-app-store,oracle-app-reader,pipeline,pipeline-oracle,audit,idempotency,seal-service,context,serialize,crypto,s3,rateLimit,portfolio-overview,inspection-history-scope}.ts`, `server/src/middleware/resolveContext.ts`, `server/src/routes/{inspections,reviewer,seals,admin,evidence,dossier,farms,equipment,analytics,webhooks,operations,context,geofence,alerts,index}.ts`, `server/src/jobs/expireSeals.ts`, `server/src/app.ts`, `server/src/index.ts`, `server/db/schema.ts`, `server/db/seed.ts`, `server/db/oracle/{schema,migrations,migrate,migrate-versions,check,app-check}.ts`, `server/db/fixtures/demo/{load,build,derive,derive-profiles,ids,derived-state,seal-fixture,reconcile-canonical-operator}.ts`, `server/package.json`, `server/drizzle.config.ts`, `server/smoke.ts`.