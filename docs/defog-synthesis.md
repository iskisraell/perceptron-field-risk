# Defog — Sompo Field Risk v1

*Documento único consolidado — especificação do produto para o dono. Autônomo, auto-contido e acionável. Redação final: 2026-08-18.*

> **⚠️ SUPERSEDED pelo pivô do motor (2026-08-18, ADR-0001..0003).** Este documento reflete o modelo **pré-pivô** ("Gemini extrai, motor determinístico decide") e trechos contradizem os ADRs vigentes. Para contratos atuais a fonte de verdade é `docs/design/contracts-canonicos.md` (vence em divergência); decisões do dono em `docs/wayfinder/map.md` (Decisions so far).

---

## 0. Tese do produto (leitura em 30 segundos)

**Sompo Field Risk v1 é um produto B2B2C equipment-first** em que a Sompo (cliente/subscritora) recebe **evidência imutável de vistoria guiada offline-first**; o **backend é dono absoluto do pipeline** (Gemini extrai, motor determinístico decide); **RBAC real em duas camadas** (Clerk = identidade + claim de role; banco da app = dono das relações de negócio); e o **Selo Sompo (CPC) + QR → Dossiê de Saúde** fecha o ciclo com um 4º ator externo: o **comprador de usado, sem conta**.

Três princípios inegociáveis (Spec #1):
1. **A IA nunca é dona do score.** Gemini extrai evidências; o motor determinístico decide. `ai_confidence` alimenta `needs_human_review`, nunca o `risk_score`.
2. **Evidência imutável.** Inspeção, fotos, snapshot de score, decisão de revisor e selo são append-only, hasheados e auditáveis.
3. **Role (claim) gatea capacidade; banco gateia dados.** São ortogonais e ambos obrigatórios.

---

## 1. Fluxo e2e com papéis B2B

### 1.1 Journey maps por ator

#### Ator 1 — RURAL_USER (produtor/operador, vistoriador de campo)

**Onboarding (fechado, sem auto-registro):** convidado por e-mail (Clerk invitation) pelo admin da FARM org (ou admin Sompo no bootstrap). Aceita → cria senha → Clerk emite identidade → webhooks `user.created` / `organizationMembership.created` fazem upsert idempotente: `users(clerk_id)` + `organization_memberships(user→FARM, role=MEMBER/OPERATOR)`. Role no claim: `RURAL_USER`. Vínculo: herda todas as farms da FARM org via membership (v1); sem granularidade por fazenda/equipamento.

**Jornada ponta a ponta:**
1. Login Clerk (device com PWA; sessão offline persistida).
2. Seleciona Polo Regional (farm) → Equipamento. Equipamento inexistente → registrado pelo admin via catálogo (o operador **não** cria equipamento).
3. Abre **Nova Vistoria Guiada** (wizard 4 passos).
4. **P1 — Contexto:** modo Campo/Transporte, GPS (auto com fallback manual), clima (fetch assíncrono; sem rede → `ATTENTION` default).
5. **P2 — Checklist binário** 5–8 itens sem jargão (manutenção, operador, estocagem, vazamentos, EPI, área, amarras, documentação).
6. **P3 — 3 fotos** (frontal, lateral, close-up serial) com qualidade por slot (good/usable/poor); captura in-app `getUserMedia` (sem galeria); **strip-all EXIF/GPS no device** + sidecar JSON assinado.
7. **P4 — Resultado imediato** (pré-revisão): score, confiança, classificação, elegibilidade provisória, flags do Gemini.
8. **Offline:** tudo vai a IndexedDB (fila local, status visível, retry manual). Rede volta → drena: `sign-upload` → PUT S3 → `confirm` → `POST /api/inspections`.
9. Acompanha histórico (calendário, tendência score×confiança, timeline de conformidade, dossiê).
10. `APPROVED_SEAL` → badge + desconto sugerido de renovação. `RE_INSPECTION_REQUESTED`/`REJECTED` → motivo auditável + nova vistoria corretiva.

**Telas:** Login Clerk · Seleção Polo/Equipamento · Wizard 4 passos · Resultado · Dashboard do Produtor (gauges, specs, contexto, tendência, calendário, timeline) · Drawer de Dossiê.

#### Ator 2 — FARM ORG ADMIN (dono/gestor da FARM)

**Entrada:** primeiro usuário da FARM org — criado no bootstrap pelo admin Sompo (`POST /api/admin/orgs`). Aceita → membership `OWNER`; promove `ADMIN`/`MEMBER` via `organization_memberships.role`.

**Jornada:** login (claim `RURAL_USER` + membership `OWNER/ADMIN`); cadastro de fazendas (`POST /api/farms`); cadastro de equipamentos (`POST /api/equipment`, serial único; nasce `NEEDS_INITIAL_INSPECTION`); gestão de membros (convite/remoção de operadores); visão de frota (ranking de risco por fazenda, filtros, alertas).

**Observação-chave:** **não é uma role separada** — é um módulo ("Administrar": Frota, Fazendas, Membros) da mesma superfície RURAL_USER, gateado por `membership_role` no banco.

#### Ator 3 — SOMPO_REVIEWER (analista de underwriting)

**Entrada:** pertence à SOMPO org (membership). **Atribuído a escopo** por admin Sompo via `sompo_access_assignments` (`POST /api/reviewer/assignments`); escopo `FARM | PORTFOLIO | EQUIPMENT`. Sem assignment → portfólio **vazio (200, não 403)**.

**Jornada:** login (claim `SOMPO_REVIEWER`); portfólio ranqueado por risco desc (filtros por fazenda/faixa/modo/busca; stats de total, pendentes, selos vigentes, alertas); abre **Dossiê** (3 fotos via CloudFront signed URL + sidecar `{appId,userId,deviceId,GPS,timestamp,serial}` + flags anti-fraude phash/GPS/dedupe + checklist por item + clima + telemetria + rubrica Gemini `{photo_quality, condition_flags, match_signal, ai_confidence}`); vê o bloco **"Por que este dossiê está qualificado/bloqueado?"** e **"CONFLITO DE INTERESSES"** (risco baixo × evidência fraca); decide **Aprovar Selo / Pedir Re-inspeção / Recusar** (comentário obrigatório em recusa/re-inspeção). Decisão gravada em `reviewer_decisions` vinculada à identidade autenticada (`reviewer_id` FK + `request_id`).

**Regra de fronteira:** o revisor **nunca** é membro da FARM; enxerga só o escopo atribuído e **nunca o nome do operador/dono**.

#### Ator 4 — DATA_ADMIN_DEMO (admin de middleware/integrações)

Membro da SOMPO org com membership `ADMIN`; claim `DATA_ADMIN_DEMO`. **Console técnico** (mapa de endpoints, payloads de exemplo, logs em tempo real, health de workers/fila, métricas); **operação** (re-processar evidência `failed`, revogar selo por fraude, auditar decisões, gerenciar atribuições); **reset sandbox** (`POST /api/admin/reset`) **somente com `NODE_ENV !== 'production'`** — em produção o endpoint não é montado.

**Observação:** o nome "DEMO" é cosmético — a role é **Middleware/Tech Admin**, mas **reset permanece demo-only**.

#### Ator 5 — COMPRADOR / REVENDA (ator externo via QR, sem conta)

**Entrada:** nenhuma. Escaneia o QR no equipamento → `https://<app>/seal/<token>` (token opaco, hasheado no banco) → **página pública do Dossiê de Saúde**. Zero-friction, no-app-install, funciona offline via PWA cacheado.

**Due diligence de compra:** selo válido/status, score-over-time, nº de inspeções, última inspeção, conformidade de manutenção, região (nunca GPS exato). **Campos LGPD-filtrados:** fotos com placas/rostos desfocados, sem nome do operador, sem dono, sem coordenadas exatas. Disclaimer: **o selo não constitui laudo técnico**. Sem conta, sem write, sem RBAC. Log de acesso auditado (`dossier_access_logs`).

### 1.2 Modelo de tenant B2B

#### Organizações — fonte de verdade no banco da app

Regra imutável: **"Clerk não é dono do modelo de negócio Sompo"**. O banco é dono das relações; Clerk é identidade + claim. **Recomendação v1: não usar Clerk Organizations.**

```sql
organizations(
  id uuid PK, type CHECK IN ('SOMPO','FARM','COOPERATIVA') NOT NULL,  -- COOPERATIVA reservada (pós-v1)
  name text NOT NULL, cnpj text UNIQUE NOT NULL,
  clerk_org_id text NULL,                 -- mapeia Clerk Organizations apenas se adotado
  status CHECK IN ('ACTIVE','SUSPENDED')
)
```

**Entrada do usuário numa org** — `organization_memberships(user_id, organization_id, role, status)` com `UNIQUE(user_id, organization_id)`:
- `role`: `OWNER|ADMIN|MEMBER` (FARM) · `ADMIN|REVIEWER|MEMBER` (SOMPO).
- `status`: `INVITED|ACTIVE|REMOVED`.
- Fluxo: admin envia convite Clerk → usuário aceita → **webhook sync idempotente** cria `users(clerk_id)` + membership `INVITED→ACTIVE` → role do claim definida no Clerk (public metadata; `user.updated` sincroniza).

#### `sompo_access_assignments` — a ponte Sompo × fazendas

Modela "Sompo pode gerenciar/revisar múltiplas fazendas" (o revisor **nunca** é membro da FARM):

| Campo | Regra |
|---|---|
| `sompo_org_id` FK | organização `type=SOMPO` |
| `reviewer_user_id` FK | users (role SOMPO_REVIEWER) |
| `scope_type` | `FARM \| PORTFOLIO \| EQUIPMENT` |
| `farm_id` / `portfolio_id` / `equipment_id` FK | conforme `scope_type` |
| `status` | `ACTIVE \| ARCHIVED` |

**Resolução de escopo do portfólio** (`GET /api/reviewer/portfolio`):
```sql
WHERE a.reviewer_user_id = :userId AND a.status='ACTIVE'
  AND ( a.scope_type='FARM'      AND a.farm_id = e.farm_id
     OR a.scope_type='PORTFOLIO' AND a.portfolio_id = p.id
     OR a.scope_type='EQUIPMENT' AND a.equipment_id = e.id )
```
Sem assignment → **200 com lista vazia**.

#### Matriz de boundary — quem enxerga o quê

| Ator | Enxerga |
|---|---|
| RURAL_USER | Farms + equipamentos da sua FARM org (via membership). Não vê outras orgs. |
| FARM OWNER/ADMIN | Igual + catálogo/membros (módulo Administrar). |
| SOMPO_REVIEWER | Só equipamentos no escopo da atribuição. Nunca vê operador/dono. |
| DATA_ADMIN_DEMO | Global (admin). |
| COMPRADOR | Apenas o dossiê público LGPD-filtrado via token. |

**Regra de negócio:** o objeto segurado é o **equipamento**, não o usuário. Toda query de listagem é filtrada por escopo resolvido no contexto (`req.ctx.farmIds` / `equipmentScope`). **v1 deliberadamente sem granularidade operador→equipamento** (`farm_workers` = post-v1).

#### Implicações de RBAC nas rotas

| Rota | Claim de role | Escopo de dados (banco) |
|---|---|---|
| `POST /api/evidence/sign-upload` · `confirm` | RURAL_USER | `userId` (dono) |
| `GET /api/evidence/:id` · `:id/signed-url` | RURAL_USER OU SOMPO_REVIEWER | dono **ou** assignment |
| `POST /api/inspections` | RURAL_USER | `farm_id ∈ req.ctx.farmIds` |
| `GET /api/inspections/:id` | RURAL_USER OU SOMPO_REVIEWER | dono **ou** assignment |
| `GET /api/equipment`, `/:id`, `/:id/inspections` | RURAL_USER OU SOMPO_REVIEWER | escopo da org **ou** assignment |
| `GET /api/farms` | RURAL_USER OU SOMPO_REVIEWER | escopo da org **ou** assignment |
| `POST /api/farms` · `POST /api/equipment` | RURAL_USER | **membership OWNER/ADMIN (banco, não claim)** |
| `GET /api/reviewer/portfolio` | SOMPO_REVIEWER | assignments do usuário |
| `POST /api/reviewer/decisions` | SOMPO_REVIEWER | inspeção ∈ assignment |
| `POST /api/reviewer/assignments` | SOMPO_ADMIN (v1 = DATA_ADMIN_DEMO) | org SOMPO |
| `GET/POST /api/admin/*` | DATA_ADMIN_DEMO | global |
| `GET /seal/:token` | **público** (sem auth) | token válido e não revogado |

### 1.3 Role propagation — Clerk (identidade/claims) × banco (relações)

| Camada | Dona de | Não é dona de |
|---|---|---|
| **Clerk** | Identidade, sessão, MFA, convites, **claim de role assinado** (`public_metadata.role`) | relações de negócio, escopo, farms, portfolio |
| **Banco da app** | `organizations`, `organization_memberships`, `farms`, `equipment`, `sompo_access_assignments`, estado da inspeção | autenticação |

**Sync Clerk → DB (webhook)** — endpoint `POST /api/webhooks/clerk` com assinatura verificada:
- `user.created` / `user.updated` → upsert em `users(clerk_id, email, name, role_claim)`.
- `organizationMembership.created/.updated/.deleted` → upsert/delete em `organization_memberships` (`INVITED→ACTIVE`).
- `session.created` → marca último login.
- **Idempotente** por `(event.type, data.id)` via `webhook_events(handler, event_id UNIQUE)`.

**Middleware recomendado (composição):**
```ts
app.use(clerkMiddleware());                    // @clerk/express, verifica JWT
export const requireRole = (...roles) => (req,res,next) =>
  roles.includes(req.auth?.role) ? next() : res.status(403).json({ error: 'ROLE_FORBIDDEN' });

export const resolveContext = async (req,res,next) => {
  req.ctx = await actorContextRepo.resolve(req.auth.userId); // Redis TTL 60s, invalidado por webhook
  next();
};
// ctx = { userId, role, orgIds, farmIds, reviewerScope: [...], isAdmin }
```

**Resolução por request (sequência):** (1) Clerk valida JWT → `req.auth.userId` + `req.auth.role`; (2) `resolveContext` monta orgs/farms/assignments (cache Redis 60s); (3) handler roda **dupla verificação** — role claim (403) **e** filtro de escopo na query (`WHERE farm_id = ANY(${ctx.farmIds})`); (4) **nunca** confiar em `orgId`/`farmId`/`equipmentId`/`role` vindos do cliente.

**Arbitragem claim × banco:** claim manda na capacidade (`SOMPO_REVIEWER` sem assignment → portfólio vazio, não 403; `RURAL_USER` com assignment no banco → 403 em rotas de reviewer). Banco manda na autorização de dados (membership `OWNER` habilita Administrar mesmo com claim `RURAL_USER`). Divergência persistente → reconciliação manual no Clerk Dashboard → webhook propaga.

### 1.4 State machine da inspeção (dois níveis: evento × equipamento)

**Nível 1 — `inspections.status` (o pipeline, por evento):**
```
DRAFT ──enviar/drenar fila──▶ SUBMITTED ──job pega──▶ PROCESSING
  ▲                            │ (falha upload)        │
  │                            ▼                        ▼
  └──nova vistoria──        FAILED_UPLOAD ◀─retry─ PROCESSING_FAILED (retry pós-Gemini)
                                                     │
                                          ┌──────────┴──────────┐
                                          ▼                     ▼
                                   PENDING_REVIEW      APPROVED_SEAL (pós-v1 auto)
                                          │
                              ┌───────────┼───────────┐
                              ▼           ▼           ▼
                       APPROVED_SEAL  REJECTED  RE_INSPECTION_REQUESTED
                              │
                              ▼
                          SUPERSEDED (nova inspeção decidida p/ mesmo equipamento)
```

| Transição | Disparo | Dono |
|---|---|---|
| `DRAFT → SUBMITTED` | envio manual OU fila offline drena | Device / RURAL_USER |
| `SUBMITTED → PROCESSING` | job BullMQ pega | Backend |
| `SUBMITTED → FAILED_UPLOAD` | falha de upload (retry manual/auto) | Backend |
| `PROCESSING → PENDING_REVIEW` | gatilhos de review (v1: todo selo passa por humano) | Motor + política |
| `PROCESSING → PROCESSING_FAILED` | Gemini malformado após N retries / Zod falha | Backend |
| `PROCESSING → APPROVED_SEAL` | **auto-selo — pós-v1** (flag `sealRequiresHumanReview=false`) | Motor |
| `PENDING_REVIEW → APPROVED_SEAL\|REJECTED\|RE_INSPECTION_REQUESTED` | decisão do reviewer | SOMPO_REVIEWER |
| `* fechado → SUPERSEDED` | nova inspeção decidida para o mesmo equipamento | Backend |
| `RE_INSPECTION_REQUESTED → DRAFT` | nova vistoria (nova inspeção, id novo) | RURAL_USER |

**Nível 2 — `equipment.status` (o perfil que sustenta o selo, derivado):**
```
NEEDS_INITIAL_INSPECTION ──1ª inspeção submetida──▶ PENDING_REVIEW
      ▲                                                │
      │ (sem inspeção válida)                          ▼ (decisão reviewer)
 SEAL_EXPIRED ◀──12m sem re-inspeção── APPROVED_SEAL   ├─▶ APPROVED_SEAL
      │            (job diário S15)                    ├─▶ REJECTED
      └──re-inspeção nova── PENDING_REVIEW             └─▶ RE_INSPECTION_REQUESTED
```
`SEAL_EXPIRED` é estado **novo** proposto: job diário expira selo com `valid_until` vencido; equipamento volta a precisar de re-inspeção. Unifica `REQUIRE_REINSPECTION` e `RE_INSPECTION_REQUESTED` do protótipo.

**Gatilhos de revisão humana (decididos pelo motor, nunca pelo LLM):** inspeção vai a `PENDING_REVIEW` se **qualquer** condição:
- `riskScore ≥ 70` · `criticalFailuresCount ≥ 1` · `evidenceConfidence < 0,50` · serial não autêntico;
- anti-fraude: phash Hamming > 2 entre as 3 fotos · GPS do sidecar diverge do declarado (> Y km) · EXIF/sidecar incoerente;
- `ai_confidence` do Gemini < limiar (alimenta `needs_human_review`, **não decide score**).

**Resolução da contradição selo-auto × selo-humano:** na v1, `APPROVED_SEAL` **exige decisão humana** (S13 "não faz selo automático" vence; o motor pré-classifica, o reviewer confirma). Auto-selo entra **pós-v1** atrás de flag `sealRequiresHumanReview=false`, liberado só após validação com dados Sompo 2024. *(Decisão do dono — ver §5-D1.)*

---

## 2. Modelo de dados canônico

### 2.1 Princípios do modelo

1. **Equipment-first:** `equipment` é o objeto segurado; `equipment.status` é **espelho derivado** da inspeção/selo corrente, não máquina própria.
2. **Agregador central `inspections`:** substitui a GOD table `inspection_events`; satélites referenciam `inspection_id`.
3. **Score imutável 1:1:** `score_snapshots` append-only, hash chain por equipamento.
4. **Fotos nunca no Postgres:** S3 privado + CloudFront signed URL; `object_key` derivado = `inspections/{inspection_id}/{id}.{ext}`.
5. **Config-driven:** `checklist_items_catalog` (pesos) e `motor_config` (JSONB versionado) são os únicos lugares com pesos/thresholds.
6. **Encoding ASCII:** classificação sem acento no banco (`CRITICO`), rótulo acentuado na UI.
7. **Enums normalizados:** clima `NORMAL/ATTENTION/CRITICAL` (sem dados → ATTENTION); checklist `passed=true` = item OK (nunca booleano invertido).

### 2.2 ERD canônico (20 tabelas: 12 núcleo + 4 preservadas + `audit_log` + 2 catálogo/QR)

**Núcleo (12):**

- **users** — `id uuid PK`, `clerk_id UNIQUE`, `email UNIQUE`, `name`, `role CHECK ('RURAL_USER','SOMPO_REVIEWER','DATA_ADMIN_DEMO')` (espelho do claim; autoridade = Clerk), `active`.
- **organizations** — `id`, `type CHECK ('SOMPO','FARM','COOPERATIVA')`, `name`, `cnpj UNIQUE`.
- **organization_memberships** — `organization_id FK`, `user_id FK`, `role CHECK ('OWNER','ADMIN','REVIEWER','MEMBER','VIEWER')`, `UNIQUE(organization_id, user_id)`.
- **farms** — `organization_id FK`, `name`, `city`, `uf char(2)`, `region`, `cep`, `lat/lng numeric(10,7)`, `active`; `INDEX(organization_id)`.
- **equipment** — `organization_id FK` (denorm p/ tenancy), `current_farm_id FK`, `name`, `type`, `make`, `model`, `serial_number UNIQUE`, `fabrication_year CHECK (1950–2100)`, `total_operating_hours`, `operation_mode_default CHECK ('CAMPO','TRANSPORTE')`, `status CHECK ('NEEDS_INITIAL_INSPECTION','PENDING_REVIEW','APPROVED_SEAL','REJECTED','RE_INSPECTION_REQUESTED')`, `latest_risk_score int`, `latest_evidence_confidence numeric(4,2)` (espelhos).
- **inspections** — agregador central. `id uuid PK (uuidv7)`, `equipment_id FK`, `farm_id FK`, `operator_id FK`, `operation_mode`, `client_request_id UNIQUE` (idempotência offline), `gps_lat/lng/accuracy_m`, `sidecar_json jsonb` (`{appId,userId,deviceId,gps,timestamp,serial}`), `status` (workflow, ver §2.4), `started_at/submitted_at/completed_at`; `INDEX(equipment_id, created_at DESC)`, `INDEX(status)`. Trigger bloqueia UPDATE dos campos capturados após `submitted_at`.
- **inspection_checklist_items** — `id bigint identity PK`, `inspection_id FK`, `item_code`, `passed boolean`; `UNIQUE(inspection_id, item_code)`.
- **checklist_items_catalog** — `item_code PK`, `label_pt`, `weight int`, `is_critical_failure`, `active`, `sort_order`.
- **evidence_assets** — fotos. `id uuid PK (uuidv7)`, `inspection_id FK` (nullable até submissão), `upload_id UNIQUE` (idempotência), `slot CHECK ('FRONT_VIEW','SERIAL_PLATE','CONDITION_DETAIL')`, `content_type CHECK ('jpeg','webp','png','heic')`, `size_bytes`, `sha256 char(64)`, `phash`, `exif_declared jsonb`, `status CHECK ('QUEUED','ANALYZING','DONE','FAILED','NEEDS_REVIEW')`, `analysis_attempts`, `analyzed_at`; `INDEX(sha256)`, `INDEX(phash)`, `UNIQUE(inspection_id, slot) WHERE inspection_id IS NOT NULL`.
- **weather_snapshots** — 1:1 por inspeção. `inspection_id FK UNIQUE`, `provider`, `lat/lng`, `temp_c`, `humidity_pct`, `wind_speed_kmh`, `precipitation_mm`, `conditions`, `weather_risk_level CHECK ('NORMAL','ATTENTION','CRITICAL')`, **`weather_risk_modifier int`** (valor final que entrou no score), `flood_risk`, `captured_at`.
- **gemini_analyses** — extração IA, nunca score. `inspection_id FK`, `attempt`, `model ('gemini-3.7-flash'|'gemini-2.5-flash')`, `model_version`, `finish_reason`, `raw_response jsonb`, `photo_quality jsonb` (por slot), `equipment_match_signal CHECK ('MATCH','PARTIAL','UNKNOWN','MISMATCH')`, `visible_condition_flags text[]`, `safety_environment_flags text[]`, `missing_views text[]`, `ai_confidence numeric(3,2)`, `ai_reasoning_summary`, `recommended_action`, `needs_human_review`; `UNIQUE(inspection_id, attempt)`.
- **score_snapshots** — imutável, 1:1. `inspection_id FK UNIQUE`, `risk_score CHECK (0..100)`, `evidence_confidence numeric(4,2) CHECK (0..1)`, `critical_failures_count`, `weather_risk_modifier`, `classification CHECK ('BAIXO_RISCO','RISCO_MODERADO','ALTO_RISCO','CRITICO')`, `recommendation`, `seal_eligible`, `renewal_discount_candidate`, `engine_version`, `config_hash`, `row_hash`, `prev_hash`. **Trigger bloqueia UPDATE/DELETE.**
- **reviewer_decisions** — `inspection_id FK`, `reviewer_id FK` (identidade autenticada), `request_id UNIQUE`, `decision CHECK ('APPROVED_SEAL','REJECTED','RE_INSPECTION_REQUESTED')`, `comments`, `evidence_reviewed uuid[]`, `decided_at`. **`UNIQUE(inspection_id)`** (o protótipo permitia duplicar — bug a não replicar).
- **sompo_access_assignments** — `reviewer_id FK`, `organization_id FK`, `farm_id FK` (null = todas as farms), `equipment_id FK` (null = portfólio), `status ('ACTIVE','ARCHIVED')`, `assigned_at`, `assigned_by`; `UNIQUE(reviewer_id, farm_id, equipment_id) WHERE status='ACTIVE'`.

**Selo e QR (novas, o coração do CPC):**
- **seals** — `id uuidv7 PK`, `equipment_id FK`, `inspection_id FK`, `score_snapshot_id FK UNIQUE`, `reviewer_decision_id FK` (NULL = auto), `status CHECK ('DRAFT','ACTIVE','EXPIRED','SUPERSEDED','REVOKED')`, `emitted_at`, `valid_until` (= data da inspeção + 12m), `issued_by ('MOTOR_AUTO'|clerk user id)`, `override_by_human`, `override_reason`, `revocation_reason`, `revoked_at`, `revoked_by ('SYSTEM'|clerk user id)`, `token_hash UNIQUE` (SHA-256 do token opaco), `seal_hash UNIQUE`, `prev_seal_hash`; `UNIQUE(equipment_id, score_snapshot_id)`; **índice parcial `seals_one_active`**: `UNIQUE(equipment_id) WHERE status='ACTIVE'`.
- **qr_tokens** — QR rotável. `seal_id FK`, `token uuid UNIQUE` (opaco), `active`, `expires_at`, `revoked_at`.

**Preservadas (fora do caminho crítico v1, alimentam o Dossiê):**
- **maintenance_records** — `equipment_id FK`, `opened_at/completed_at`, `maintenance_type CHECK ('PREVENTIVE','CORRECTIVE','CALIBRATION','INSPECTION')`, `work_order`, `provider`, `findings`, `cost_brl`, `next_due_at`, `status ('COMPLETED','OPEN','SCHEDULED')`.
- **telemetry_snapshots** — `equipment_id FK`, `captured_at`, `engine_hours`, `engine_temp_c`, `hydraulic_pressure_bar`, `fuel_level_pct`, `vibration_mm_s`, `gps`, `operation_mode`, `anomaly_level`, `source`.
- **insurance_policies** — `equipment_id FK`, `policy_number UNIQUE`, `product`, `coverage_limit_brl`, `deductible_brl`, `issued_at`, `renewal_date`, `status ('ACTIVE','REVIEW','EXPIRED')`. **v1 borderline** (desconto de renovação depende dela).
- **risk_alerts** — `equipment_id FK`, `inspection_id FK null`, `severity ('INFO','WARNING','CRITICAL')`, `category`, `title/description/recommended_action`, `status ('OPEN','ACKNOWLEDGED','RESOLVED')`.

**Transversal:**
- **audit_log** — `id bigint identity PK`, `entity_type`, `entity_id`, `actor_id FK null`, `action CHECK ('CREATE','UPDATE','DELETE','STATUS_CHANGE','DECISION','SYNC')`, `before/after jsonb`, `request_id` (correlação com Idempotency-Key), `occurred_at`; `INDEX(entity_type, entity_id, occurred_at)`.
- **idempotency_keys** (padrão) — `key TEXT PK` (hash SHA-256 da chave em repouso), `resource_type`, `resource_id`, `request_hash` (rejeita mesma chave com corpo diferente → 409), `created_at`, `expires_at` (24h).
- **webhook_events** — `(handler, event_id UNIQUE)` para idempotência de webhooks.
- **dossier_access_logs** — log de acesso ao dossiê público.

**Mapa para o pipeline de 12 passos:** (1) wizard offline → `inspections` draft + `inspection_checklist_items` + `evidence_assets` (QUEUED); (2) fila IndexedDB → `client_request_id`/`upload_id`; (3) upload S3 → `QUEUED→ANALYZING`; (4) BullMQ (`jobId = upload_id`); (5) Gemini 3 fotos/1 chamada → `gemini_analyses`; (6) validação evidência (sha256+phash+sidecar) → `DONE|FAILED|NEEDS_REVIEW`; (7) motor → `score_snapshots`; (8) snapshot imutável + `inspections.status`; (9) read model dashboard/ranking; (10) review humano → `reviewer_decisions`; (11) selo + QR → `seals` ACTIVE + `qr_tokens`; (12) comprador → Dossiê via `qr_tokens`.

### 2.3 Imutabilidade (3 camadas)

- **Append-only** (sem UPDATE/DELETE): `inspections` (campos capturados), `evidence_assets`, `gemini_analyses`, `score_snapshots`, `reviewer_decisions`, `seals` (histórico), `qr_tokens`, `audit_log` — com **trigger `RAISE EXCEPTION`** + RLS. UPDATE permitido só nos campos de workflow de `inspections`/`equipment`.
- **Integridade por linha:** `score_snapshots.row_hash = sha256(serialização canônica da linha)`; `evidence_assets.sha256 = sha256(bytes do arquivo)` (S3 com Object Lock WORM ou versionamento; `object_key` derivado do uuidv7, nunca reescrito).
- **Hash chain por equipamento:** `score_snapshots.prev_hash` → `row_hash` do snapshot anterior (ordenado por `created_at`); a linha mais recente ancora a história.
- **Auditoria:** `audit_log` registra toda transição com `before/after` + `request_id`; decisões de revisor vinculadas à identidade autenticada. Edições de `farms`/`equipment`/`sompo_access_assignments` obrigatoriamente via `audit_log`.

### 2.4 Idempotência

| Ponto de falha | Chave | Garantia |
|---|---|---|
| `sign-upload` / `confirm` retry | `upload_id` (server-side, reusado) | `UNIQUE(upload_id)`; re-confirm não duplica (INSERT ... ON CONFLICT DO NOTHING) |
| `POST /api/inspections` (rede dupla/drenagem) | `client_request_id` (gerado no device) | `UNIQUE(client_request_id)`; retry retorna a inspeção existente |
| `POST /api/reviewer/decisions` | `request_id` | `UNIQUE(request_id)`; re-submissão não duplica |
| Score por inspeção | `UNIQUE(inspection_id)` em `score_snapshots` | 1 snapshot/inspeção |
| Emissão de selo | `UNIQUE(equipment_id, score_snapshot_id)` + `seals_one_active` | retry = no-op (200, não erro); no máx. 1 ativo |
| Dedupe perceptual de fotos | `phash` (Hamming ≤2) + `sha256` | mesma foto reusada → flag `NEEDS_REVIEW` (nunca rejeição silenciosa) |

Header **`Idempotency-Key` padronizado** em todos os POSTs de mutação (`/api/inspections`, `/api/reviewer/decisions`, `/api/seals/issue`, `/api/seals/:id/revoke`), espelhado em `audit_log.request_id`. Retry com a mesma chave → mesmo resultado; mesma chave com corpo diferente → 409.

### 2.5 Workflow de status (enums e transições)

**`inspections.status`** (pipeline; corrige o enum do modelo — ver §6):
```
DRAFT → SUBMITTED → PROCESSING → PENDING_REVIEW → APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED
          │ falha upload          │ pós-Gemini
          ▼                       ▼
     FAILED_UPLOAD          PROCESSING_FAILED
```

**`evidence_assets.status`:** `QUEUED → ANALYZING → DONE` · `→ FAILED` (retry ≤N) · `→ NEEDS_REVIEW → DONE | FAILED`. Colisão de nomenclatura resolvida: `NEEDS_REVIEW` (evidência) ≠ `PENDING_REVIEW` (inspeção). Se 1 das 3 fotos fica `FAILED`, a inspeção permanece `PENDING_REVIEW` até re-upload ou decisão (gap do dono).

**`seals.status`:** `ACTIVE → EXPIRED` (job diário, `valid_until` vencido) · `→ REVOKED` (fraude/falha crítica; motivo auditável) · `→ SUPERSEDED` (nova inspeção emitida na mesma TX).

**`equipment.status`:** espelho derivado (mesmo enum do workflow); `SEAL_EXPIRED` entra via job de expiração.

### 2.6 Diff vs protótipo (16 tabelas)

**Preservar/transformar:** `organizations`, `users` (+`clerk_id`, role-espelho), `organization_memberships` (roles normalizadas), `farms` (+`organization_id`), `equipment` (+`organization_id`; `active_seal_candidate`/`latest_*` viram derivados), `inspection_events`→**`inspections`** (+`operator_id`, `client_request_id`, `sidecar_json`; checklist sai do JSON), `evidence_assets` (uuidv7=s3 key, sha256, phash, upload_id, lifecycle), `weather_snapshots` (LEVEL normalizado), `gemini_analyses` (+raw/version/attempt; nunca score), `score_snapshots` (+engine_version/config_hash/row_hash/prev_hash; conf 0–1), `reviewer_decisions` (+`reviewer_id` FK, `request_id`, `evidence_reviewed`), `sompo_access_assignments` (+`reviewer_id` FK; `reviewer_name` texto sai), `maintenance_records`, `telemetry_snapshots`, `risk_alerts`, `insurance_policies` (preservadas).

**Descartar:** satélites 1:1 com `inspection_event_id` PK; thresholds divergentes (30/55/80 · 30/50/70 · ≥50); `checklist_json` TEXT e booleanas soltas; `active_seal_candidate`/`latest_*` como fonte; `reviewer_name` como chave de negócio; encoding `'Crítico'`/`'Critico'`; auto-aprovação `riskScore<50`; placeholder SVG/QR do README.

**Novas:** `inspections` (agregador), `inspection_checklist_items`, `checklist_items_catalog`, `seals`, `qr_tokens`, `audit_log`, `idempotency_keys`, `webhook_events`, `dossier_access_logs`.

### 2.7 ERD (Mermaid)

```mermaid
erDiagram
    organizations ||--o{ organization_memberships : "tem membros"
    users ||--o{ organization_memberships : "é membro"
    organizations ||--o{ farms : "possui"
    farms ||--o{ equipment : "abriga"
    organizations ||--o{ sompo_access_assignments : "escopo de revisor"
    users ||--o{ sompo_access_assignments : "revisor atribuído"
    users ||--o{ inspections : "operador captura"
    equipment ||--o{ inspections : "perfil acumulado"
    inspections ||--o{ inspection_checklist_items : "checklist"
    inspections ||--o{ evidence_assets : "fotos"
    inspections ||--|| weather_snapshots : "clima 1:1"
    inspections ||--o{ gemini_analyses : "extração IA"
    inspections ||--|| score_snapshots : "score imutável 1:1"
    inspections ||--o{ reviewer_decisions : "decisões"
    users ||--o{ reviewer_decisions : "revisor decide"
    equipment ||--o{ seals : "emite selos"
    seals ||--o{ qr_tokens : "QR rotativo"
    equipment ||--o{ maintenance_records : "histórico"
    equipment ||--o{ telemetry_snapshots : "telemetria OEM"
    equipment ||--o{ insurance_policies : "apólices"
    equipment ||--o{ risk_alerts : "alerta"
    audit_log }o--o{ inspections : "audita transições"
    audit_log }o--o{ reviewer_decisions : "audita decisões"
    audit_log }o--o{ seals : "audita emissão/revogação"
```

---

## 3. Motor de análise: posição sobre ML/DL

### 3.1 Posição oficial da v1 — determinístico, config-driven, zero treino

O motor é uma **função pura, determinística** (`calculateInspectionScores`, centralizada em S09) — **única dona do score**. Não há parâmetros aprendidos, função de perda ou treinamento; os pesos são **definidos por julgamento de negócio/atuarial** e auditáveis. Mesma entrada → mesma saída (testável com `seed → expected`).

**Fórmula base v1:** `riskScore = 30` (base) + clima (`CRITICAL +20`/`ATTENTION +10`/`NORMAL 0`) + vazamento visível `+25` + manutenção atrasada `+20` + operador não treinado `+15` + estocagem inadequada `+10` + EPI ausente `+15` + área/obstáculos `+10` + transporte (`Campo +5`/`Transporte +15`) + documentação `+5`, `clamp(0,100)`.

**Thresholds de classificação (config única, dono do rebuild):** `<49 Baixo · 49–68 Moderado · 69–83 Alto · ≥84 Crítico`. **Elegibilidade do selo:** `riskScore ≤ 65` **E** `evidenceConfidence ≥ 0,80` **E** serial autêntico **E** inspeção `≤ 12m` **E** `criticalFailuresCount == 0` **E** sem falha crítica nos últimos 12 meses. Descontos `−10%..+15%` (teto `−20%`, continuidade `+2,5%/ano`).

**`evidenceConfidence` (0–100 → 0–1) — fórmula proposta (única fonte, desbloqueia o selo):**
```
conf = 20 (checklist íntegro)
     + 20 (GPS + timestamp válidos)
     + foto por slot (máx 60): good=20 · usable=16 (0,8×) · poor=6 (0,3×) · missing=0
     − 10 (serial ausente/não-legível)
     − 20 (phash Hamming > 2 entre fotos)
     − 20 (GPS do sidecar diverge do declarado)
     clamp(0,100) → /100
```
`ai_confidence` do Gemini **não entra aqui** (violaria o princípio #1); é armazenado e usado só para `needs_human_review`.

**Config-driven:** `motor_config` (JSONB versionado) é dono de pesos/thresholds — mudança sem deploy. `score_snapshots.engine_version` + `config_hash` gravados por linha (auditabilidade quando pesos mudarem).

### 3.2 O RNA acadêmico — e por que não pertence à v1

O artefato do Sprint 2 é um `MLPRegressor` sklearn (128–64–32, ReLU, Adam) que produz "Score de Risco do Motorista 0–100" de 15 features de telemetria veicular (254.880 motoristas), com target **híbrido NÃO supervisionado** (Isolation Forest 50% + distância ao centroide seguro 50%) — **não existe label real de sinistro** (R² 0,998 / MAE 0,896 / acurácia 97,8% são sobre o alvo fabricado). Motivos para **não** subir:
1. **Domínio diferente** — motorista/telemetria veicular não transfere para equipamento agrícola/vistoria.
2. **Target proxy sintético sem validação atuarial** — risco regulatório (SUSEP) e de seleção adversa.
3. **Fere o princípio inegociável #1** — quebra explicabilidade do Selo/QR e trilha auditável.
4. **Honestidade estatística** — as "97,8%" medem a aproximação do alvo artificial, não previsão de sinistro real.

### 3.3 Opções de ML/DL com trade-offs

| Opção | O quê | Dados | Deploy | Veredito v1 |
|---|---|---|---|---|
| **(a) Status quo** | Motor determinístico + Gemini extrai evidências | Nenhum adicional | Motor in-process EC2 `sa-east-1`; Gemini via Vertex AI `southamerica-east1` | **RECOMENDADO** |
| **(b) Modelo custom de dano** (YOLO/classificador) | Detectar vazamento/corrosão/desgaste na foto | Dataset rotulado **não existe** (cold start caro) | GPU EC2 `g4dn/g5`/Vertex/SageMaker; ONNX no device | NÃO — Gemini já faz; revisitar só se custo/latência virar gargalo ou exigência offline |
| **(c) Calibração de pesos** (regressão/ranking) | Aprender pesos/thresholds ótimos mantendo runtime determinístico | Features × outcome real (sinistro ≤N meses) — **não existe** | **Treino batch** → coeficientes na config; runtime continua regra pura | **Próximo passo natural, NÃO agora** |
| **(d) Ranker de revisão** | Ordenar fila PENDING_REVIEW por risco de misclassificação | Decisões históricas + outcomes; começa heurístico | In-process / Redis (sem GPU) | Pós-v1, quando a fila saturar |

### 3.4 Roadmap com gatilhos concretos

| Fase | O quê | Gatilho para iniciar | Deploy |
|---|---|---|---|
| **F0 (v1)** | Motor determinístico + Gemini extrai | — | EC2 `sa-east-1` + Vertex AI `southamerica-east1` |
| **F1 (pós go-live)** | Instrumentar outcomes (inspeção/selo → sinistro/falha/re-inspeção) | Go-live | batch/ETL |
| **F2 — Calibração (opção c)** | Regressão/logística nos fatores; validação atuarial (backtest vs sinistralidade) | **Dataset rotulado com follow-up ≥1 ano** OU **dados Sompo 2024 ligados a equipamento/fazenda** | Treino batch (EC2/Vertex Training) → coeficientes na config |
| **F3 — Modelo de dano (opção b)** | YOLO/classificador por custo/latência ou offline on-device | **Custo/latência Gemini proibitivos** OU exigência offline | GPU EC2/Vertex/SageMaker, ou ONNX no device |
| **F4 — Ranker (opção d)** | Priorização da fila humana | **Backlog de revisão > capacidade** | In-process / Redis |

**Regra de ouro:** nenhuma fase de ML entra sem **dataset rotulado com outcome real**. A condição de go-live do S09 já exige validação com dados Sompo 2024.

### 3.5 Riscos de ir a ML/DL cedo

1. Subscrição sem base atuarial (target sintético → risco regulatório/seleção adversa). 2. Transferência inválida (motorista → equipamento). 3. Caixa-preta vs regulação (SUSEP exige explicabilidade). 4. Fere decisão do dono de 2026-08-17 ("IA nunca dona do score"). 5. Cold start/custo (dataset de fotos não existe). 6. Overfitting ao simulado (seed determinístico; ML aprende o gerador, não o mundo). 7. Estouro do cronograma (S01–S15 já têm M0–M4; v1 em 2027-01-31).

**Conclusão:** o motor da v1 **não treina modelo** — é regra pura e auditável, um trunfo (explicabilidade + LGPD + regulação). ML real fica para **F2**, disparado por dataset rotulado com sinistralidade, com **treino batch + coeficientes na config** (runtime continua determinístico). Deploy hoje: **EC2 `sa-east-1` (motor, in-process) + Vertex AI `southamerica-east1` (Gemini)**.

---

## 4. Selo Sompo + QR

### 4.1 Modelo de emissão — o selo como certificado derivado, não um flag

O selo é um **certificado derivado, imutável e assinado** (entidade `seals`), vinculado a um `score_snapshot` e (quando houver) a uma decisão de revisor. `sealEligible`/`APPROVED_SEAL` do protótipo permanecem como *estado de inspeção*, mas não são o certificado.

```
score_snapshot (imutável) ──> motor (S09)
   ├─ sealEligible && !needsHumanReview ──► APPROVED_SEAL + seals (auto, sem revisor)
   ├─ needsHumanReview ──► PENDING_REVIEW ──► reviewer_decisions
   │        ├─ APPROVED_SEAL ──► seals (humano, reviewer_decision_id)
   │        ├─ REJECTED ──► sem selo (motivo auditável)
   │        └─ RE_INSPECTION_REQUESTED ──► sem selo; exige nova vistoria
   └─ !sealEligible ──► sem selo (block com motivo auditável)
```
- `needsHumanReview` é decidido **pelo motor** (nunca pelo LLM).
- **Posição v1 (alinhada a S13):** selo exige decisão humana; auto-selo é pós-v1 atrás de flag. *(Decisão do dono — §5-D1.)*
- **Override do revisor:** aprovar caso não-elegível **só com `override_reason` obrigatório** + `seals.override_by_human=true` (recomendação; decisão do dono).

**Emissão — SQL de transação única (exactly-once efetivo):**
```sql
BEGIN;
SELECT id FROM score_snapshots WHERE id = $1 FOR UPDATE;          -- serializa
INSERT INTO seals(...) VALUES(...)
  ON CONFLICT (equipment_id, score_snapshot_id) DO NOTHING;        -- retry = no-op
-- se nada retornou: SELECT do selo existente e devolve (200, não erro)
UPDATE equipment SET active_seal_id = $seal_id WHERE id = $2
  AND (active_seal_id IS NULL OR active_seal_id = $seal_id);
UPDATE seals SET status='SUPERSEDED' WHERE equipment_id=$2 AND status='ACTIVE'
  AND id <> $seal_id;                                              -- re-inspeção: antigo vira SUPERSEDED
COMMIT;
```
`UNIQUE(equipment_id, score_snapshot_id)` + índice parcial `seals_one_active` garantem a invariante de "no máximo 1 selo ativo por equipamento". Validade: **12m a partir da data da inspeção** (`valid_until = inspection.occurred_at + 12m`), não da emissão.

**Relação two-level (confusão resolvida):** `inspection.status` = workflow da vistoria (imutável; `APPROVED_SEAL` permanece). `seals.status` = ciclo do certificado. Inspeção `APPROVED_SEAL` cujo selo foi `REVOKED` mantém o status de inspeção; `equipment.active_seal_id` passa a NULL e o dossiê mostra "REVOKED". Evidência imutável ≠ certificado eterno.

### 4.2 Idempotência da emissão (3 camadas)

1. **Banco:** `score_snapshots UNIQUE(inspection_id)`; `seals UNIQUE(equipment_id, score_snapshot_id)` + `seals_one_active`; transação com `SELECT FOR UPDATE` + `ON CONFLICT DO NOTHING` → segunda execução do worker BullMQ vira read do existente.
2. **API:** header `Idempotency-Key` (uuidv7 gerado no cliente) em todos os POSTs de mutação; tabela `idempotency_keys(key hash, resource_type, resource_id, request_hash, expires 24h)`; mesma chave → mesmo resultado; mesma chave com corpo diferente → 409.
3. **Revisor duplica:** transação `SELECT inspection FOR UPDATE` → decisão já existe: mesma → **200 no-op**; diferente → **409**. `reviewer_decisions` ganha `UNIQUE(inspection_id)`.

**Frontend:** chave gerada **uma vez por ação lógica** antes do 1º request (mantida em IndexedDB); falha → retry com a **mesma** chave (nunca regenerar); 409 → não reenvia, mostra estado vigente; botão desabilitado enquanto `pending`.

### 4.3 Payload do QR — token opaco (não JWT)

| Critério | JWT curto | Token opaco aleatório |
|---|---|---|
| QR densidade | Ruim (~200+ chars; adesivo em máquina agrícola, 70% offline) | Bom (~43 chars base64url) |
| Revogação | Ilusória (exige status no DB de qualquer forma) | O(1): `UPDATE seals SET status='REVOKED'` |
| Vazamento de DB | Todos os QRs forjáveis (chave deriva) | Token guardado como hash → vazamento não permite minting |
| Rotação de segredo | Invalida todos os QRs emitidos | Por token, individual |
| Enumeração | Difícil (assinado) | Impossível (128 bits) |

```
URL  = https://selo.sompo.agro/d/<token>
token = base64url(32 bytes aleatórios)      // ~43 chars
token_hash = SHA-256(token) → seals.token_hash (UNIQUE)
```
`token_hash` (não o token) é o único valor persistido; o token cru é devolvido **uma única vez** na emissão para gravar no QR. Rota pública `GET /api/public/dossiers/:token` → hasheia, lookup, DTO LGPD-safe. Token inexistente → **404 genérico** (não 403/200 vazio, para não confirmar existência).

### 4.4 Página pública do Dossiê (sem auth, read-only, LGPD-safe)

- **Exibir:** identidade do equipamento (marca/modelo/ano, **série mascarada — últimos 4**, horas, fazenda → apenas cidade/região, **nunca GPS**); **score atual + série histórica** (score-over-time) e timeline de conformidade; inspeções (data, modo, classificação, selo emitido/negado com motivo); selo (status, nº, validade, assinatura). **Sem fotos brutas** (ou só via CloudFront signed URL 60s–10min, sem rosto/placa legível).
- **Nunca:** nome do operador, dados pessoais, GPS, fotos com identificação.
- **Anti-abuso:** rate limit por IP (10 req/min via Redis/BullMQ); token de alta entropia (deep-link não enumerável); `robots.txt` bloqueia `/d/*` + `X-Robots-Tag: noindex,nofollow`; `Cache-Control: no-store`; sem rota pública de listagem (única entrada é o token).

### 4.5 Ciclo de vida do selo (máquina de estados)

```
            [nova vistoria + snapshot imutável]
                        │
   motor: elegível && sem trigger? ──► ACTIVE (auto)   [pós-v1]
                        │ não
              PENDING_REVIEW ── revisor ──► ACTIVE (override?) | (negado)
                        │
   ┌────────────────────┴──────────────────────────────┐
   [ACTIVE]                                         [negado] fim
   ├─ valid_until vence (job diário BullMQ) ──► EXPIRED
   ├─ nova inspeção emitida (mesma TX) ──► SUPERSEDED (novo nasce ACTIVE)
   ├─ falha crítica nova confirmada ──► REVOKED (auto, revoked_by='SYSTEM')
   └─ fraude confirmada (phash duplicado/GPS divergente — revisor) ──► REVOKED
```

- **Re-inspeção = novo snapshot = novo selo, sempre** (transação única; antigo → SUPERSEDED).
- **Re-avaliação:** deterioração → não emite; selo antigo permanece ACTIVE até `valid_until`, **exceto** falha crítica nova → REVOKED imediato.
- **Revogação:** gatilhos = falha crítica nova (sistema) e fraude (revisor); `revoked_by = 'SYSTEM'` ou revisor (identidade autenticada), **`revocation_reason` obrigatório**. Endpoint novo: `POST /api/seals/:id/revoke` (SOMPO_REVIEWER/DATA_ADMIN_DEMO). **Não existe hoje — o S12 precisa adicionar.**
- **Expiração:** job diário (BullMQ cron): `status='ACTIVE' AND valid_until < now()` → EXPIRED.
- **Histórico visível:** o dossiê mostra a **timeline de selos** (status, validade, inspeção de origem) — cadeia completa emitido → substituído/revogado → novo.

### 4.6 Não-repúdio (a "cadeia de confiança" que faltava)

- **Hash chain de snapshots:** `snapshot_hash = SHA-256(prev_snapshot_hash || raw_snapshot_json || inspection_id)` por equipamento — imutável e verificável.
- **Hash do selo:** `seal_hash = SHA-256(snapshot.snapshot_hash || seal_id || emitted_at || COALESCE(reviewer_decision_id,'') || token_hash)`; `prev_seal_hash` encadeia ao selo anterior → não-repúdio do histórico.
- **Assinatura assimétrica (Ed25519) server-side:** `seal_signature` (chave privada em Secret Manager/KMS; pública via `GET /api/public-key`, JWKS). Comprador verifica: (1) assinatura válida + status ACTIVE → selo genuíno; (2) `seal_hash` bate com o banco; (3) fotos via signed URL com phash consistente. **Cobre o vazio do C2PA postergado**, com custo baixo.
- **Não-repúdio da decisão:** `reviewer_decisions.decided_by` (Clerk user id) + `decision_hash` encadeado.
- **Relação com anti-fraude (S07):** duas camadas complementares — (1) evidência fotográfica íntegra/deduplicada (SHA-256 no ingest + phash Hamming ≤2); (2) interpretação (snapshot + decisão) assinada e encadeada. O selo assina a segunda, que referencia a primeira.

---

## 5. Decisões pendentes do dono (priorizadas)

| # | Decisão | Recomendação do arquiteto | Impacto / Bloqueia |
|---|---|---|---|
| **D1** | **Auto-selo na v1**: inspeção limpa (sem gatilho de review) emite selo sem parecer humano? | **Não na v1** — toda emissão passa por decisão humana (S13); auto-selo pós-v1 atrás de `sealRequiresHumanReview=false` após validação com dados Sompo 2024 | Arquitetura do selo; S12/S13 |
| **D2** | **Validade do selo**: 12m a partir da inspeção (recomendo) ou da emissão? | A partir da **inspeção** (`valid_until = occurred_at + 12m`) | S12 (job de expiração); S15 |
| **D3** | **Override do revisor**: permitir aprovar caso não-elegível? | Sim, **só com `override_reason` obrigatório** + `override_by_human=true` | S13 |
| **D4** | **Revogação**: quem pode revogar e gatilhos exatos | Sistema para falha crítica nova; revisor para fraude; `revocation_reason` obrigatório; `POST /api/seals/:id/revoke` | S12 (endpoint novo) |
| **D5** | **Dossiê público × LGPD**: quais campos públicos via QR + **base legal** | Sem fotos brutas, sem GPS, sem nome; série/região/status sim. **Base legal precisa de aval (LGPD)** | S12; 4º ator |
| **D6** | **`evidenceConfidence`**: aprovar a fórmula proposta (20+20+foto±penalidades, clamp /100) | Aprovar fórmula §3.1 (única fonte; desbloqueia selo) | S09 |
| **D7** | **Idempotency-Key nos POSTs**: adotar como padrão | Sim — header padrão em todos os POSTs de mutação + `idempotency_keys` | S03/S06/S12 |
| **D8** | **COOPERATIVA na v1?** e uso de Clerk Organizations | **Não** na v1 (reservar no enum); **sem** Clerk Organizations (banco dono) | Schema/S02 |
| **D9** | **Onboarding**: quem cria farms/equipment e via quais endpoints | FARM OWNER/ADMIN via `POST /api/farms`/`/api/equipment`; catálogo nasce do admin, não da 1ª inspeção | S02/S03 |
| **D10** | **Clima no score**: confirmar moeda única e pesos | LEVEL no banco; motor converte `CRITICAL +20 / ATTENTION +10 / NORMAL 0` | S09 |
| **D11** | **`DATA_ADMIN_DEMO` em produção**: fronteira demo × produto | Nome cosmético; role vira Middleware/Tech Admin; **reset permanece demo-only** (`NODE_ENV !== 'production'`) | S04/auth |
| **D12** | **ML/DL fora da v1**: registrar formalmente a decisão + dono da calibração | Motor determinístico na v1; calibração F2 com dados Sompo 2024 (dono: underwriting; trimestral) | Roadmap |
| **D13** | **`insurance_policies` na v1** (descontos −10%..+15%, teto −20% dependem dela) | **Espelho** mínimo se o desconto de renovação entrar na v1; senão pós-v1 | S09/S12 |
| **D14** | **Gestão da chave Ed25519** do selo | KMS/Secret Manager, rotação, pública via JWKS | S12 |
| **D15** | **Nomenclatura do repo**: `sompo-field-risk` (GH) × `sompo-perceptron-v2` (local); snapshot `2cf821b` não existe localmente | Confirmar `sompo-field-risk` como canônico; commitar snapshot | Rastreabilidade |
| **D16** | **Re-inspeção × selo anterior**: revoga ou coexiste? | **Coexiste até `valid_until`** (SUPERSEDED no histórico; REVOKED só com falha crítica) | S12 |
| **D17** | **Fotos `FAILED`**: inspeção com 1 das 3 fotos `FAILED` segue para review? | Permanece `PENDING_REVIEW` até re-upload ou decisão; nunca rejeição silenciosa | S07/S13 |

---

## 6. Contradições e gaps nas docs atuais + atualizações sugeridas

### 6.1 Tabela consolidada de contradições

| # | Fonte A | Fonte B | Resolução proposta |
|---|---|---|---|
| 1 | map.md: "auth desde o primeiro commit" (S04 em M0) | `field-risk-flow.html` FASE 1: "sem auth nem deploy" | Auth-primeiro vence; HTML reescrito |
| 2 | Thresholds mock 30/55/80 | seed 30/50/70 · server ≥50 · filtro 35/60 | **49/69/84** centralizado em `motor_config` |
| 3 | `data-model-3nf`: toda inspeção passa por PENDING_REVIEW | S13: "não faz selo automático"; S12: "elegibilidade do motor" | v1: **toda emissão de selo exige humano**; auto pós-v1 |
| 4 | Clima `+2/+1/−1` (clima-api-spec) | `+20/+10` (motor) · seed `30/15` | Moeda única LEVEL; motor converte `+20/+10/0` |
| 5 | `lgpd-privacidade-fotos`: strip-all EXIF/GPS no device | Passo 7/S07: "GPS×EXIF" | Cruzar **GPS declarado × GPS do sidecar**; EXIF bruto morre no device |
| 6 | map.md: `organizations` SOMPO/FARM | memória 2026-06-21: SOMPO/COOPERATIVA | v1 SOMPO/FARM; `COOPERATIVA` reservada |
| 7 | SQLite `evidence_assets` 1:N | Postgres 1:1 (`inspection_event_id` PK) | Rebuild 1:N com `inspection_id` FK + `slot` |
| 8 | `'Crítico'` (SQLite) | `'Critico'` (Postgres) | Enum ASCII `CRITICO` + rótulo acentuado na UI |
| 9 | `POST /api/inspection-events` | `POST /api/equipment/:id/inspections` | Rebuild: `POST /api/inspections` (sem equipment no path) |
| 10 | `evidence_assets.status=needs_review` | workflow inspeção `PENDING_REVIEW` | `NEEDS_REVIEW` (evidência) ≠ `PENDING_REVIEW` (inspeção); mapear explicitamente |
| 11 | GH: 15 slices S01–S15 | wayfinder: 12 tickets; S11–S15 "specless" | Este defog especifica S11–S13; S14/S15 = AWS/CI-CD |
| 12 | wayfinder `pipeline-gemini-backend blocked_by scaffold-base` | GH S08 `blocked_by S06` | GH vence (Gemini precisa de imagens no S3) |
| 13 | `farm_workers` na memória | `data-model-3nf` sem `farm_workers` | v1: RURAL_USER vê frota da org; `farm_workers` pós-v1 |
| 14 | `renewalDiscountCandidate` no motor | nenhuma entidade de apólice/renovação | v1 expõe candidatura + % sugerido; apólice vive no sistema Sompo |
| 15 | C2PA postergado (resolved) | nenhum rastro de quando reentra | v1: token opaco + hash + revogação + Ed25519; C2PA via ADR dedicado |
| 16 | `inspections.status` do data model = enum de equipamento | state machine E2E (DRAFT/SUBMITTED/PROCESSING...) | **Corrigir enum de `inspections` para o pipeline** (DRAFT..SUPERSEDED); `equipment.status` deriva |
| 17 | `post /api/admin/seals/:id/revoke` (E2E) | `POST /api/seals/:id/revoke` (Selo defog) | Unificar: `POST /api/seals/:id/revoke` com role SOMPO_REVIEWER/DATA_ADMIN_DEMO |
| 18 | `weather_snapshots.weather_risk_modifier` como coluna | E2E: motor converte LEVEL→modifier | Coluna guarda o valor final que **entrou** no score (rastro auditável) |
| 19 | `seals.valid_until = inspection + 12m` | protótipo `issued_at + 12m` | 12m **a partir da inspeção** (D2) |
| 20 | `idempotency_keys` (Selo defog) | `client_request_id`/`upload_id`/`request_id` (data model) | Adotar header `Idempotency-Key` como padrão; chaves de domínio mapeadas a ele |

### 6.2 Atualizações sugeridas nas docs

**`map.md` (roadmap):**
- Marcar auth-first como decidido (S04 em M0); remover "Sem auth nem deploy" do HTML.
- S11–S13: anexar as especificações deste defog (estado da inspeção, selo/QR, dossiê, revogação, expiração).
- S12 ganha escopo extra vs GH atual: emissão, QR opaco, dossiê público, `POST /api/seals/:id/revoke`, job de expiração.
- Adicionar `SEAL_EXPIRED` ao workflow de equipamento (S15).
- Confirmar nomenclatura do repo (`sompo-field-risk`) e commitar o snapshot `2cf821b` (rastreabilidade).

**Tickets GH (issues #1–#16):**
- **S02:** incluir entidades ausentes do schema canônico — `seals`, `qr_tokens`, `inspections` (agregador), `inspection_checklist_items`, `checklist_items_catalog`, `audit_log`, `idempotency_keys`, `webhook_events`, `dossier_access_logs`; corrigir enum de `inspections.status`; índice parcial `seals_one_active`; constraints de idempotência.
- **S03:** `Idempotency-Key` nos POSTs; rota pública `GET /api/public/dossiers/:token` (404 genérico); webhooks Clerk idempotentes.
- **S06/S07:** `object_key` derivado; `sha256`/`phash`; resolver a contradição GPS×EXIF (cruzamento GPS declarado × sidecar).
- **S09:** centralizar thresholds em `motor_config` (49/69/84); aprovar fórmula de `evidenceConfidence`; gravar `engine_version`/`config_hash`.
- **S12:** emissão idempotente (transação única), token opaco, dossiê LGPD-safe, revogação, expiração, não-repúdio (hash chain + Ed25519).
- **S13:** `reviewer_decisions` com `UNIQUE(inspection_id)` + `reviewer_id` FK + `decision_hash`; override com `override_reason`.

**Especificação de produto (novo artefato único sugerido):** consolidar os 4 defogs neste documento como a **única fonte de verdade** para S02–S04 e S11–S15, com as 17 decisões do dono da §5 resolvidas antes do início de S09/S12.

---

**Conclusão do defog:** o produto é um **tenant equipment-first** em que role (claim Clerk) gatea capacidade e o banco gateia dados; a inspeção vive em máquina de estados de dois níveis (evento × equipamento) com **revisão humana obrigatória para o selo na v1**; o motor é **determinístico e config-driven** (Gemini só extrai, nunca decide); e o **Selo Sompo (CPC) via QR → Dossiê de Saúde LGPD-safe** fecha o ciclo com o comprador de usado. As primeiras lacunas a fechar em S02/S03/S12: as entidades `inspections` e `seals` + endpoints de onboarding/catálogo/atribuição/revogação e o padrão de idempotência. Nenhuma mudança de código é necessária para este documento — ele é a especificação consolidada que desbloqueia S02–S04 e S11–S15.