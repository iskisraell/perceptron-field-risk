# Contrato da API — Sompo Field Risk (REST + auth/RBAC)

> ⚠️ **Oracle First (ADR-0005, 2026-08-26):** o contrato público permanece válido; a persistência do backend migra para o schema `FR_*` do Oracle. As entidades de operação de campo (vistoria de abertura, operação, horímetro), alertas operacionais e geofence serão adicionadas nas slices S2–S5.

> Documento de design do contrato público do backend e do middleware de auth.
> Ancoragem: ADR-0001 (Gemini decision maker) · ADR-0002 (score em 2 níveis) · ADR-0003 (formato B) · `docs/design/motor-spec.md` · `docs/defog-synthesis.md` (§1 RBAC, §2 modelo de dados, §4 selo/QR) · glossário `CONTEXT.md`.
> Tickets de origem: `docs/wayfinder/tickets/api-openapi-auth.md`, `pipeline-gemini-backend.md`, `clerk-integracao.md`, `upload-s3-assincrono.md`, `dossie-selo-qr.md`.
> Esqueleto OpenAPI 3.1: `docs/design/openapi.yaml` (arquivo-irmão deste documento).

---

## 1. Princípios do contrato

1. **O backend é guardião de fatos, não autor do score.** O Gemini decide o **score de vistoria** (formato B) e consolida o **perfil do equipamento**. A API **nunca aceita score/julgamento de IA vindo do cliente** — `POST /api/inspections` só recebe evidência bruta (checklist + contexto + fotos já confirmadas). Qualquer campo de julgamento (score, classificação, eixos, divergência, `ai_confidence`, `needs_human_review`) no payload é **rejeitado** (400).
2. **RBAC em duas camadas.** Clerk = identidade + claim de role assinado (capacidade); banco da app = dono das relações de negócio (escopo de dados). **Ambas obrigatórias**: o claim gateia a rota (`requireRole`), o banco gateia a linha (`req.ctx.farmIds` / escopo de revisor). Nunca confiar em `orgId`/`farmId`/`equipmentId`/`role` vindos do cliente.
3. **Idempotência e imutabilidade são contratuais.** Todo POST de mutação aceita o header `Idempotency-Key`; retry com a mesma chave → mesmo resultado (200), mesma chave com corpo diferente → **409**. Campos capturados da vistoria são append-only (UPDATE/DELETE bloqueados por trigger).
4. **Erro em envelope único** (seção 4). Validação de input via Zod estrito (rejeita chaves desconhecidas).
5. **LGPD desde o design.** Fotos nunca trafegam em JSON (só presigned PUT / CloudFront signed URL). Dossiê público é DTO LGPD-filtrado. Gemini em produção via Vertex `southamerica-east1`.

---

## 2. Visão geral das rotas

| Grupo | Método e path | Claim (Clerk) | Escopo de dados (banco) |
|---|---|---|---|
| Health | `GET /api/health` | público | — |
| Evidence | `POST /api/evidence/sign-upload` | RURAL_USER | `userId` (dono) |
| Evidence | `POST /api/evidence/confirm` | RURAL_USER | `userId` (dono) |
| Evidence | `GET /api/evidence/:id` | RURAL_USER · SOMPO_REVIEWER | dono **ou** assignment |
| Evidence | `GET /api/evidence/:id/signed-url` | RURAL_USER · SOMPO_REVIEWER | dono **ou** assignment |
| Inspections | `POST /api/inspections` | RURAL_USER | `farm_id ∈ req.ctx.farmIds` |
| Inspections | `GET /api/inspections` | RURAL_USER | própria (operator_id) |
| Inspections | `GET /api/inspections/:id` | RURAL_USER · SOMPO_REVIEWER | dono **ou** assignment |
| Equipment | `GET /api/equipment` | RURAL_USER · SOMPO_REVIEWER | escopo da org **ou** assignment |
| Equipment | `POST /api/equipment` | RURAL_USER | **membership OWNER/ADMIN** (banco) |
| Equipment | `GET /api/equipment/:id` | RURAL_USER · SOMPO_REVIEWER | escopo da org **ou** assignment |
| Equipment | `GET /api/equipment/:id/inspections` | RURAL_USER · SOMPO_REVIEWER | escopo da org **ou** assignment |
| Equipment | `GET /api/equipment/:id/profile` | RURAL_USER · SOMPO_REVIEWER | escopo da org **ou** assignment |
| Farms | `GET /api/farms` | RURAL_USER · SOMPO_REVIEWER | escopo da org **ou** assignment |
| Farms | `POST /api/farms` | RURAL_USER | **membership OWNER/ADMIN** (banco) |
| Reviewer | `GET /api/reviewer/portfolio` | SOMPO_REVIEWER | assignments do usuário |
| Reviewer | `POST /api/reviewer/decisions` | SOMPO_REVIEWER | inspeção ∈ assignment |
| Reviewer | `POST /api/reviewer/assignments` | DATA_ADMIN_DEMO (v1 = SOMPO_ADMIN) | org SOMPO |
| Seals | `POST /api/seals/:id/revoke` | SOMPO_REVIEWER · DATA_ADMIN_DEMO | inspeção/selo ∈ assignment (revisor) · global (admin) |
| Admin | `GET /api/admin/overview` | DATA_ADMIN_DEMO | global |
| Admin | `GET /api/admin/logs` | DATA_ADMIN_DEMO | global |
| Admin | `POST /api/admin/evidence/:id/reprocess` | DATA_ADMIN_DEMO | global |
| Admin | `POST /api/admin/orgs` | DATA_ADMIN_DEMO | global |
| Admin | `POST /api/admin/reset` | DATA_ADMIN_DEMO | global · **somente `NODE_ENV !== 'production'`** |
| Público | `GET /api/public/dossiers/:token` | público (sem auth) | token válido e não revogado |
| Público | `GET /api/public-key` | público (sem auth) | — |
| Webhook | `POST /api/webhooks/clerk` | assinatura Svix verificada | upsert idempotente |

> **FARM ORG ADMIN não é claim.** É o mesmo `RURAL_USER` + membership `OWNER/ADMIN` no banco, habilitando o módulo Administrar (rotas de POST de farms/equipment).

---

## 3. Auth e middleware (ordem de execução)

```
1. helmet()                       → headers de segurança (CSP, HSTS, nosniff…)
2. cors({ origin: FRONTEND_ORIGIN, credentials: true })   → CORS restrito, nunca '*'
3. express.json({ limit: '100kb' })  → arquivos vão ao S3; JSON é só metadado
4. rateLimit por IP (Redis em prod)  → proteção global + alvos sensíveis
5. clerkMiddleware({ publishableKey }) → valida JWT Bearer; injeta req.auth
6. requireRole(...roles)          → 403 ROLE_FORBIDDEN se claim não bate
7. resolveContext                 → req.ctx (orgIds, farmIds, reviewerScope; Redis TTL 60s)
8. validação Zod estrita por rota  → 400 VALIDATION_ERROR
9. handler com dupla verificação   → claim (já passou) + filtro de escopo na query
```

### 3.1 `clerkMiddleware`

- Uso global, como já está em `server/src/index.ts`.
- Resolve `req.auth.userId` e o **claim de role assinado** (`public_metadata.role` / custom claim no session token). Nunca persistir JWT no cliente; `useAuth().getToken()` na hora da chamada.
- Chaves: `CLERK_SECRET_KEY` (server) e `CLERK_PUBLISHABLE_KEY` (fallback `VITE_CLERK_PUBLISHABLE_KEY`).

### 3.2 `requireRole`

```ts
export const requireRole = (...roles: Role[]) => (req, res, next) =>
  req.auth?.isAuthenticated && roles.includes(req.auth.role)
    ? next()
    : res.status(403).json({ error: { code: 'ROLE_FORBIDDEN', ... } });
```

- 401 quando `!isAuthenticated`; 403 quando autenticado sem a role.
- **Arbitragem claim × banco**: claim manda na capacidade (ex.: `SOMPO_REVIEWER` sem assignment → portfólio **200 vazio**, não 403). Banco manda na autorização de dados (membership `OWNER` habilita Administrar mesmo com claim `RURAL_USER`).

### 3.3 `resolveContext` (escopo de dados)

```ts
req.ctx = await actorContextRepo.resolve(req.auth.userId) // Redis TTL 60s, invalidado por webhook
// ctx = { userId, role, orgIds, farmIds, reviewerScope: [...], isAdmin }
```

- Toda listagem/leitura filtra por escopo: `WHERE farm_id = ANY(${ctx.farmIds})`, ou `assignment` para revisor, ou `operator_id = :userId`.
- Revisor **nunca** enxerga nome do operador/dono.

### 3.4 CORS / helmet

- `cors({ origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173', credentials: true, methods: ['GET','POST'], allowedHeaders: ['Content-Type','Authorization','Idempotency-Key'] })`.
- `helmet()` com defaults; headers `X-Robots-Tag: noindex,nofollow` e `Cache-Control: no-store` nas respostas do dossiê público.

---

## 4. Envelope de erro padrão

```jsonc
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Descrição legível em pt-BR.",
    "details": [ { "field": "checklist", "issue": "itemCode desconhecido: MANUTENCAO_X" } ],
    "requestId": "uuid"             // correlaciona com audit_log.request_id
  }
}
```

| HTTP | Código | Quando |
|---|---|---|
| 400 | `VALIDATION_ERROR` | Zod estrito falhou; campo inválido/desconhecido; chave desconhecida rejeitada |
| 401 | `UNAUTHORIZED` | JWT ausente/inválido/expirado |
| 403 | `ROLE_FORBIDDEN` | autenticado sem a role do claim |
| 403 | `SCOPE_FORBIDDEN` | autenticado mas fora do escopo de dados (ex.: farm não pertence à org) |
| 404 | `NOT_FOUND` | recurso inexistente; **404 genérico no dossiê público** (não confirma existência) |
| 409 | `IDEMPOTENCY_CONFLICT` | mesma `Idempotency-Key` com corpo diferente |
| 409 | `STATE_CONFLICT` | violação de máquina de estados / unicidade de negócio (ex.: decisão de revisor já existe e difere; serial duplicado) |
| 422 | `EVIDENCE_NOT_READY` | evidência não está `DONE` ao submeter a vistoria |
| 422 | `FACT_VETO` | guardião de fatos vetou (anti-fraude/sanidade) — inspeção vai a estado auditável, nunca erro silencioso |
| 429 | `RATE_LIMITED` | limite de requisições por IP/usuário |
| 500 | `INTERNAL_ERROR` | erro inesperado (requestId para rastreio) |

Regras: envelope **sempre** no corpo; `details` opcional (preenchido em 400/409); `requestId` sempre presente em respostas de erro e de sucesso (header `X-Request-Id` + campo).

---

## 5. Validação de input

- **Zod estrito por rota** (`.strict()`): chave desconhecida → 400 com a lista das chaves rejeitadas.
- **`POST /api/inspections` é o caso especial**: além de `.strict()`, existe lista explícita de campos **proibidos** (julgamento de IA). Se qualquer um aparecer, o erro nomeia o campo e explica a política (ex.: `"riskScore" não é aceito do cliente — o score de vistoria é decidido pelo Gemini no servidor`).
- Enums com encoding ASCII no banco (`CRITICO`), rótulo acentuado na UI. JSON da API usa os valores do formato B (`BAIXO|MODERADO|ALTO|CRITICO`).

---

## 6. Paginação

- **Query params:** `page` (1-based, default 1) · `pageSize` (default 20, máx 100).
- **Resposta** (toda listagem):

```jsonc
{
  "data": [ /* itens */ ],
  "page": 1,
  "pageSize": 20,
  "total": 137,
  "hasMore": true
}
```

- Ordenação por campo explícito via `sort` (whitelist por rota). `audit_log` e dossiê são candidatos a cursor pós-v1 (ver §12).

---

## 7. Rate limit

| Alvo | Limite | Backing |
|---|---|---|
| Global | 100 req/min por IP | Redis (prod) / in-memory (dev) |
| Dossiê público (`/api/public/dossiers/:token`) | 10 req/min por IP | Redis/BullMQ |
| `sign-upload` | 30 uploads/h por usuário | Redis |

429 retorna `RATE_LIMITED` com header `Retry-After`.

---

## 8. Rotas — fluxo de evidência

### 8.1 `POST /api/evidence/sign-upload` — presigned PUT

- **Auth:** RURAL_USER. **Idempotência:** `uploadId` gerado no servidor (reusado em retry).
- **Body:**
```jsonc
{
  "slot": "FRONT_VIEW",              // FRONT_VIEW | LATERAL_VIEW | SERIAL_PLATE (C3)
  "contentType": "image/jpeg",       // allowlist: jpeg|webp|png|heic
  "sizeBytes": 5242880,
  "inspectionId": null               // opcional: vistoria draft de origem
}
```
- **Resposta 201:**
```jsonc
{
  "uploadId": "uuidv7",
  "s3Key": "evidence/uuidv7.jpeg",   // uuidv7 = chave S3, gerada no servidor
  "presignedUrl": "https://s3…/…?X-Amz-Signature=…",  // PUT direto, expira em ~5min
  "expiresInSeconds": 300,
  "headers": { "Content-Type": "image/jpeg" }
}
```
- **Status:** 201 · 400 (MIME/size fora da allowlist) · 401 · 403 · 429.
- CORS do bucket restrito ao origin do app (gotcha do PUT direto).

### 8.2 `POST /api/evidence/confirm`

- **Auth:** RURAL_USER. **Idempotência:** `uploadId` → `UNIQUE(upload_id)`; re-confirm não duplica (no-op 200).
- **Body:**
```jsonc
{
  "uploadId": "uuidv7",
  "inspectionId": null,
  "slot": "FRONT_VIEW",
  "sha256": "hex(64)",
  "sizeBytes": 5242880,
  "sidecar": { "appId": "sompo-app", "userId": "user_…", "deviceId": "d-…",
               "gps": { "lat": -23.5, "lng": -46.6, "accuracyM": 8 },
               "timestamp": "2026-08-18T13:00:00Z", "serial": "ABC-1234" }
}
```
- **Servidor:** lê magic bytes no S3, confere EXIF (deve estar stripped no device — se presente, flag), confere SHA-256, calcula phash (dedupe perceptual) e enfileira job (`jobId = uploadId`).
- **Resposta 200:**
```jsonc
{ "evidenceId": "uuidv7", "status": "QUEUED" }   // QUEUED|ANALYZING|DONE|FAILED|NEEDS_REVIEW
```
- **Status:** 200 (idempotente) · 400 · 401 · 403 · 422 (SHA-256 não confere).

### 8.3 `GET /api/evidence/:id`

- **Auth:** RURAL_USER (dono) · SOMPO_REVIEWER (assignment). **Escopo:** dono ou assignment.
- **Resposta 200:** `EvidenceAsset` + status + resumo da análise (foto nunca em base64; sempre via signed-url).
- **Status:** 200 · 401 · 403 (`SCOPE_FORBIDDEN`) · 404.

### 8.4 `GET /api/evidence/:id/signed-url`

- **Auth:** RURAL_USER (dono) · SOMPO_REVIEWER (assignment).
- **Resposta 200:**
```jsonc
{ "url": "https://cloudfront…/…?Signature=…", "expiresInSeconds": 600 }   // 60s–10min
```
- **Status:** 200 · 401 · 403 · 404. Visualização pós-análise; polling via `GET /api/evidence/:id`.

---

## 9. Rotas — vistorias (inspections)

### 9.1 `POST /api/inspections` — cria o pipeline a partir de evidência bruta

> **Regra de ouro do contrato:** este endpoint **nunca aceita score/IA do cliente**. O payload é exclusivamente evidência bruta. Qualquer campo de julgamento → 400.

- **Auth:** RURAL_USER. **Idempotência:** `clientRequestId` (gerado no device) → `UNIQUE(client_request_id)`; retry → 200 com a inspeção existente.
- **Body (somente evidência bruta):**
```jsonc
{
  "clientRequestId": "uuidv7",
  "equipmentId": "uuid",
  "farmId": "uuid",
  "operationMode": "CAMPO",             // CAMPO | TRANSPORTE
  "occurredAt": "2026-08-18T09:30:00-03:00",   // C4: timestamp local do device ao concluir o wizard (offline-first)
  "gps": { "lat": -23.5, "lng": -46.6, "accuracyM": 8 },
  "checklist": [ { "itemCode": "MAINTENANCE_UP_TO_DATE", "passed": true } ],
  "evidenceAssetIds": ["uuid", "uuid", "uuid"]    // 3 slots já confirmados (DONE)
}
```
- **Campos proibidos (lista explícita, rejeitados em 400):** `riskScore`, `classification`, `axis`, `divergence`, `evidenceFlags`, `aiConfidence`, `needsHumanReview`, `recommendation`, `score`, `verdict` — qualquer campo de julgamento de IA, **em snake_case ou camelCase** (ex.: `ai_confidence`/`aiConfidence`, `evidence_flags`/`evidenceFlags` — C9).
- **Servidor valida:** `farmId ∈ ctx.farmIds` · equipamento pertence à farm · evidências são do usuário e `DONE` · `itemCode`s existem no catálogo. Insere `DRAFT → SUBMITTED` e enfileira o pipeline (BullMQ). O score de vistoria nasce **no servidor**, pela Gemini + guardião (ver §11).
- **Resposta 201:**
```jsonc
{
  "id": "uuidv7",
  "status": "SUBMITTED",                // DRAFT|SUBMITTED|PROCESSING|PENDING_REVIEW|APPROVED_SEAL|REJECTED|RE_INSPECTION_REQUESTED|FAILED_UPLOAD|PROCESSING_FAILED|SUPERSEDED (C8)
  "clientRequestId": "uuidv7",
  "occurredAt": "2026-08-18T09:30:00-03:00",
  "submittedAt": "2026-08-18T13:00:01Z"
}
```
- **Status:** 201 · **200 (idempotente)** · 400 (`VALIDATION_ERROR` / campo de IA) · 401 · 403 (`SCOPE_FORBIDDEN`) · 409 (`STATE_CONFLICT` serial/etc.) · 422 (`EVIDENCE_NOT_READY`).

### 9.2 `GET /api/inspections` — histórico do operador

- **Auth:** RURAL_USER (própria). **Query:** `status` · `equipmentId` · `from`/`to` · paginação.
- **Resposta 200:** `Page<Inspection>` (resumo; sem `raw_response`).

### 9.3 `GET /api/inspections/:id`

- **Auth:** RURAL_USER (dono) · SOMPO_REVIEWER (assignment).
- **Resposta 200:** inspeção completa — evidências, checklist, clima (`weather_snapshots`), **análise Gemini formato B** (`gemini_analyses`), **snapshot de score** (`score_snapshots`) e referência ao perfil. `raw_response` (texto bruto do Gemini) só para SOMPO_REVIEWER/DATA_ADMIN_DEMO; RURAL_USER vê o formato B estruturado + observações.
- **Status:** 200 · 401 · 403 · 404.

---

## 10. Rotas — equipamento, fazendas, revisor, selo, admin, público

### 10.1 Equipment

| Rota | Auth | Resposta |
|---|---|---|
| `GET /api/equipment` | RURAL_USER · SOMPO_REVIEWER | `Page<Equipment>`; filtros `farmId`, `status`, `q` (marca/modelo/série), `sort` |
| `POST /api/equipment` | RURAL_USER + **membership OWNER/ADMIN** | cria equipamento (catálogo), `serial_number UNIQUE`, nasce `NEEDS_INITIAL_INSPECTION`; 201 / 409 serial duplicado |
| `GET /api/equipment/:id` | RURAL_USER · SOMPO_REVIEWER | `Equipment` + resumo do perfil |
| `GET /api/equipment/:id/inspections` | RURAL_USER · SOMPO_REVIEWER | `Page<Inspection>` do ativo |
| `GET /api/equipment/:id/profile` | RURAL_USER · SOMPO_REVIEWER | **perfil do equipamento** (ADR-0002) |
| `GET /api/equipment/:id/telemetry` | RURAL_USER · SOMPO_REVIEWER | agregado Oracle read-only ou estado `MAPPING_PENDING`/`NO_DATA`/`SOURCE_UNAVAILABLE`, sempre com proveniência |

**`EquipmentProfile` (o veredito do ativo) — contrato canônico (C1):**
```jsonc
{
  "equipmentId": "uuid",
  "assetScore": 55,                   // 0–100, score do ATIVO. NUNCA riskScore nem profile_score (C1)
  "assetClassification": "MODERADO",  // BAIXO | MODERADO | ALTO | CRITICO
  "trend": "PIORANDO",                // MELHORANDO | PIORANDO | ESTAVEL | INSUFICIENTE
  "trendBasis": "3 pontos (2025-11, 2026-03, 2026-08)",
  "axisSummary": {
    "physical_condition":     { "trend": "PIORANDO", "consistent": true,  "observations": ["desgaste progressivo na esteira"] },
    "operational_compliance": { "trend": "ESTAVEL",  "consistent": false, "observations": ["divergência recorrente em manutenção"] },
    "context":                { "trend": "ESTAVEL",  "consistent": true,  "observations": ["sem agravantes ambientais recorrentes"] }
  },
  "compliance": { "consistent": false, "consistentAxis": ["physical_condition", "context"],
                  "inconsistentAxis": ["operational_compliance"], "observations": ["divergência checklist×visão em 3 de 5"] },
  "historyFlags": [
    { "code": "DIVERGENCE_RECURRENT", "severity": "CRITICAL", "detail": "divergência checklist×visão em 3 de 5", "blocking": true },
    { "code": "REJECTED_RECENT",      "severity": "WARNING",  "detail": "vistoria rejeitada em 2026-06-01", "blocking": false }
  ],
  "seal": { "eligible": false, "reason": "divergência recorrente e rejeição recente", "blockingFlags": ["DIVERGENCE_RECURRENT"] },
  "awaitingReview": false,
  "recommendation": "Realizar vistoria corretiva e reavaliar o perfil.",
  "aiConfidence": 0.81,
  "needsHumanReview": true,
  "window": { "includedCount": 5, "minAt": "2026-03-01T10:00:00-03:00", "maxAt": "2026-08-18T09:30:00-03:00", "pendingReviewCount": 0 },
  "currentSeal": { "status": "ACTIVE", "validUntil": "2027-08-18", "tokenUrl": null },
  "generatedAt": "2026-08-18T13:00:05Z"
}
```
> Formato e janela N do perfil: **decididos** (P4/P5 — `perfil-equipamento.md`; contrato canônico em `contracts-canonicos.md`). A elegibilidade do Selo (`seal.eligible`) é propriedade do perfil (C12/ADR-0002); `currentSeal` (certificado vigente) é distinto da recomendação.

### 10.2 Farms

| Rota | Auth | Resposta |
|---|---|---|
| `GET /api/farms` | RURAL_USER · SOMPO_REVIEWER | `Page<Farm>` do escopo |
| `POST /api/farms` | RURAL_USER + **membership OWNER/ADMIN** | cria fazenda; 201 |

### 10.3 Reviewer

**`GET /api/reviewer/portfolio`** (SOMPO_REVIEWER)
- Ranqueado por risco desc; filtros `farmId`, `riskRange`, `operationMode`, `q`; stats `{ total, pendingReview, activeSeals, alerts }`.
- **`farmId` confirmado no contrato** (`PortfolioParams.farmId`, camelCase) e aceito pela query da rota (`reviewerPortfolioQuerySchema.farmId`) — filtra as vistorias do portfólio por fazenda.
- **Sem assignment → 200 com lista vazia** (nunca 403).

**`POST /api/reviewer/decisions`** (SOMPO_REVIEWER)
- **Decisão vinculada à identidade autenticada** — `reviewerId` vem de `req.auth`, nunca do body. Idempotente por `request_id` (`Idempotency-Key`) + `UNIQUE(inspection_id)`.
- **Body:**
```jsonc
{
  "inspectionId": "uuid",
  "decision": "APPROVED_SEAL",        // APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED
  "comments": "…",                    // obrigatório em REJECTED / RE_INSPECTION_REQUESTED
  "evidenceReviewed": ["uuid","uuid","uuid"]
}
```
- **Resposta 201:** `ReviewerDecision` (`id`, `decision`, `reviewerId`, `decidedAt`).
- **Status:** 201 · 200 (replay no-op) · 400 (comentário obrigatório faltando) · 403 (`SCOPE_FORBIDDEN` — inspeção fora do assignment) · 409 (decisão já existe e difere).

**`POST /api/reviewer/assignments`** (DATA_ADMIN_DEMO, v1 = SOMPO_ADMIN)
- **Body:** `{ "reviewerUserId": "user_…", "scopeType": "FARM|PORTFOLIO|EQUIPMENT", "farmId": null, "portfolioId": null, "equipmentId": null, "status": "ACTIVE" }`.

### 10.4 Seals (selo)

- `POST /api/seals/:id/revoke` (SOMPO_REVIEWER · DATA_ADMIN_DEMO) — `{ "reason": "obrigatório" }`; `revokedBy` do auth; idempotente. Gatilhos: falha crítica nova (sistema) / fraude (revisor).
- `POST /api/seals/issue` — **reservado, não montado na v1** (auto-selo pós-v1 atrás de `sealRequiresHumanReview=false`). Na v1 a emissão é efeito da decisão `APPROVED_SEAL` (transação única: `seals ACTIVE` + `qr_tokens` + `equipment.status`).

### 10.5 Admin (DATA_ADMIN_DEMO — console técnico)

| Rota | Uso |
|---|---|
| `GET /api/admin/overview` | stats, health de workers/fila, métricas |
| `GET /api/admin/logs` | `audit_log` filtrado (`entityType`, `entityId`, `actorId`, `action`), paginado |
| `POST /api/admin/evidence/:id/reprocess` | re-enfileira evidência `FAILED` |
| `POST /api/admin/orgs` | bootstrap de org (FARM/SOMPO) e membership OWNER |
| `POST /api/admin/reset` | **montado somente se `NODE_ENV !== 'production'`**; reset de sandbox |

### 10.6 Público (comprador/revenda, sem conta)

**`GET /api/public/dossiers/:token`** — rota pública canônica do Dossiê. Formas antigas `/seal/:token` e `/d/:token` (docs de análise `defog-*`) estão aposentadas; só esta rota existe.
- **Auth:** nenhum. Token opaco (~43 chars base64url); só o hash (`token_hash`) fica no banco. Rate limit 10 req/min/IP → `429 RATE_LIMITED` + header `Retry-After`.
- **DTO LGPD-filtrado (C13) — expõe SOMENTE campos não quase-identificantes:** `equipment { make, model, fabricationYear, totalOperatingHours }`, `profile { assetScore?, assetClassification?, trend?, seal { status, reason, validUntil? } }`, `inspections[] { date, operationMode, classification, riskScore, sealDecision? }` e `disclaimer`. `riskScore` por vistoria é o **indicador operacional** que sustenta score-over-time (D3) — sem comentário de revisor. **`reason` é enum estruturado** (`SealReason`), **nunca comentário livre do revisor**. Decisão LGPD **aprovada** (A5/D5 — gate F1, `contracts-canonicos.md` §7.1).
- **Nunca:** nome do operador, dados pessoais, GPS, serial (nem mascarado), cidade/região, fotos com identificação, RBAC, `raw_response`.
- **Headers anti-abuso em TODA resposta (200/404/429):** `Cache-Control: no-store` · `X-Robots-Tag: noindex,nofollow`.
- **Matriz de estados (D0):**
  | Selo / QR | HTTP | Comportamento |
  |---|---|---|
  | token curto (<20) ou desconhecido | 404 | corpo genérico idêntico — não confirma existência |
  | selo `DRAFT` | 404 | selo não emitido nunca é público |
  | selo `REVOKED` | 404 | anti-engenharia — nunca expõe o motivo |
  | QR inativo (`active=false`) **com selo `ACTIVE`** | 404 | token de acesso desativado de cert. vigente (revogação/edge) |
  | selo `ACTIVE` | 200 | `reason: ELIGIBLE`, `validUntil` presente |
  | selo `EXPIRED` | 200 | `status: EXPIRED`, `reason: EXPIRED` — QR inativo é o estado normal (expirou); copy pública "vencido", NUNCA "revogado" |
  | selo `SUPERSEDED` | 200 | `status: SUPERSEDED`, `reason: SUPERSEDED` — substituído por cert. recente |
  | perfil ausente | 200 | `profile` limitado ao que existir |
  | falha de backend | 500 | `INTERNAL_ERROR`, envelope único sem detalhe interno |

  > A matriz é coberta por teste HTTP (`server/src/routes/dossier.test.ts`). `EXPIRED`/`SUPERSEDED` entram no `SealReason` como motivo próprio (nunca `SEAL_REVOKED`).

**`GET /api/public-key`**
- Ed25519 pública (JWKS) para verificação da assinatura do selo (não-repúdio).
- **D5 (dev-mode):** quando `SEAL_SIGNING_PRIVATE_KEY` está configurada no ambiente, devolve o JWKS real; sem a chave, responde `{ keys: [] }` e a UI mantém copy honesta ("assinatura em desenvolvimento"). Assinatura gravada em `FR_SEALS.SEAL_SIGNATURE` (JSON `{alg, sig, keyId}`) sobre os bytes do `seal_hash`. Chave em KMS/Secret Manager é F4.

### 10.7 Webhook Clerk

- `POST /api/webhooks/clerk` — assinatura Svix verificada; idempotente por `(handler, event_id)`. Eventos: `user.created/.updated` → upsert `users(clerk_id,…)`; `organizationMembership.created/.updated/.deleted` → upsert `organization_memberships`; `session.created` → último login. Invalida cache de `req.ctx`.

### 10.8 Calendário de análises (P0 analytics)

**`GET /api/analytics/calendar`** (SOMPO_REVIEWER · RURAL_USER com escopo)
- **Query:** `from`/`to` (ISO datetime com offset, obrigatórios) + `farmId`/`equipmentId` (opcionais) + paginação.
- **Base de data: `occurredAt`** (C4) — timestamp local do device ao concluir o wizard. O período filtra por `occurred_at`.
- **Resposta:** `Page<CalendarEvent>` — **eventos crus, 1 por vistoria com score_snapshot**:
```jsonc
{
  "data": [
    {
      "inspectionId": "uuidv7",
      "occurredAt": "2026-08-18T09:30:00-03:00",   // base do calendário (C4)
      "equipmentId": "uuid",
      "farmId": "uuid",
      "status": "PENDING_REVIEW",                  // InspectionStatus (C8)
      "riskScore": 62,                             // score de VISTORIA (evento, score_snapshots)
      "classification": "MODERADO",
      "criticalFailuresCount": 1,                  // fato binário do snapshot
      "needsHumanReview": true
    }
  ],
  "page": 1, "pageSize": 20, "total": 137, "hasMore": true
}
```
- **Separação `riskScore` vs `assetScore` (C1):** o calendário expõe **somente** o score de vistoria (evento). O `assetScore` (perfil do ativo) NÃO entra neste DTO — o perfil é consumido via `GET /api/equipment/:id/profile`. Nenhum campo novo mistura os dois.
- **Frontend consumidor fiel:** a UI formata os eventos e o `status` via `INSPECTION_STATUS_META` (label/tone, `server/src/types/contracts.ts`); **nunca calcula score, agregação, classificação ou elegibilidade**. Agregados do período (média, distribuição, cobertura) são responsabilidade do backend (P1).
- **Status:** 200 · 400 (`VALIDATION_ERROR`) · 401 · 403.

### 10.9 Portfólio analítico do reviewer (P0.6)

**`GET /api/analytics/portfolio`** (SOMPO_REVIEWER)
- **Query:** `farmId`, `riskRange`, `operationMode` e `q` são opcionais e filtram o mesmo recorte de vistorias analisadas.
- **Escopo:** o backend expande a atribuição `PORTFOLIO` para as fazendas da organização cliente. Sem assignment, responde 200 com agregados vazios.
- **Resposta:** agregados do escopo e uma leitura por equipamento, sem cálculo de score no cliente:
```jsonc
{
  "summary": {
    "equipmentCount": 6,
    "inspectionCount": 40,
    "avgRiskScore": 47,
    "activeSeals": 1,
    "pendingReviewCount": 10,
    "alertCount": 9,
    "highRiskEquipmentCount": 2,
    "equipmentWithProfileCount": 6
  },
  "byFarm": [{ "farmId": "uuid", "farmName": "Fazenda", "equipmentCount": 3, "inspectionCount": 19, "avgRiskScore": 51 }],
  "distribution": [{ "classification": "BAIXO", "count": 24 }],
  "byEquipment": [{
    "equipmentId": "uuid",
    "farmId": "uuid",
    "farmName": "Fazenda",
    "make": "John Deere",
    "model": "6M 190",
    "serialMasked": "DMO-****01",
    "inspectionCount": 7,
    "pendingReviewCount": 2,
    "highRiskInspectionCount": 1,
    "divergenceCount": 1,
    "avgRiskScore": 54,
    "latestInspectionAt": "2026-08-18T12:30:00Z", // última vistoria dentro do recorte filtrado
    "latestRiskScore": 62,
    "latestClassification": "MODERADO",
    "latestStatus": "PENDING_REVIEW",
    "assetScore": 48,
    "assetClassification": "BAIXO",
    "trend": "MELHORANDO",
    "sealStatus": null,
    "sealValidUntil": null
  }]
}
```
- **Separação `riskScore` vs `assetScore`:** `avgRiskScore` e `latestRiskScore` são scores de vistoria. `assetScore` é o perfil vigente do equipamento. A UI deve manter essa origem explícita.
- **Fazenda e recorte:** `farmId`/`farmName` em `byEquipment` representam a fazenda atual do ativo. Os contadores e a “última vistoria” respeitam os filtros aplicados.
- **Status:** 200 · 400 (`VALIDATION_ERROR`) · 401 · 403.

---

## 11. Coreografia do pipeline (upload → worker → Gemini → guardião → snapshot → perfil → selo)

```
 device                 backend (guardião)               Gemini (decision maker)        reviewer / comprador
 ──────                 ───────────────────               ────────────────────────        ─────────────────────
 1. wizard 4 passos     ──► draft local (IndexedDB)
    gera clientRequestId
    + uploadIds
 2. POST sign-upload ──► presigned PUT ──► S3 (direto)
 3. PUT S3 (direto)
 4. POST confirm ──────► magic bytes + SHA-256 + EXIF
                        + phash dedupe; evidência QUEUED→ANALYZING
                        + job BullMQ (jobId=uploadId)            [anti-fraude nível 1]
 5. POST inspections ─► valida escopo (farm ∈ ctx.farmIds),
                        evidências DONE, checklist do catálogo
                        insere DRAFT→SUBMITTED; enfileira pipeline
 6. worker ───────────► validação de arquivo (sha256/phash/sidecar)
 7.                                    ──────────────────────────► Gemini vistoria
                        1 chamada, 3 fotos rotuladas + checklist
                        + contexto (clima Open-Meteo, GPS, modo,
                        telemetria se houver) → formato B
 8. guardião de fatos ─► vetos binários:
    sanidade: JSON válido, finishReason ok, riskScore 0–100,
              classification válido → senão PROCESSING_FAILED (retry ≤N)
    anti-fraude: phash duplicado (Hamming ≤2), GPS sidecar × declarado,
              serial não autêntico → evidência NEEDS_REVIEW
              + inspeção PENDING_REVIEW (nunca rejeição silenciosa)
    estado: idempotência, imutabilidade, máquina de estados, hash chain
 9. snapshot imutável ─► score_snapshots (append-only, row_hash+prev_hash)
                        inspeção PROCESSING → PENDING_REVIEW
                        (gatilho: needs_human_review | divergência
                         checklist×visão | risco ≥ threshold |
                         ai_confidence < limiar)
10.                                    ──────────────────────────► Gemini perfil
                        consolida últimas N vistorias →
                        equipment_profile (score, tendência,
                        conformidade, elegibilidade do selo)
11. review humano ─────► POST /api/reviewer/decisions
                        (APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED)
12. selo ──────────────► transação única: seals ACTIVE + qr_tokens
                        (token opaco, só hash) + equipment.status
13. comprador ─────────► QR → GET /api/public/dossiers/:token → DTO LGPD-safe
```

- **Onde nada é síncrono-pesado:** nenhum request faz análise Gemini. Só enfileira.
- **Dupla camada anti-fraude:** nível 1 no ingest (confirm/worker, antes do Gemini) e nível 2 no guardião (pós-Gemini: sanidade da saída + cruzamento serial/GPS).
- **Divergência checklist × evidência visual → revisão humana obrigatória** (guardião de conflitos), nunca decisão silenciosa.
- **Perfil re-computado:** a cada vistoria que fecha snapshot (evento dispara estágio do pipeline). Disparo alternativo (job agendado / sob demanda) é **P5 em aberto** (§12).

---

## 12. Decisões em aberto (dono/orquestrador)

| # | Pergunta | Estado |
|---|---|---|
| A1 | Formato e janela N do **perfil do equipamento** (P4) | **Resolvido (C1)** — `perfil-equipamento.md` §4 + `contracts-canonicos.md` |
| A2 | Quando o perfil é re-computado (P5) | **Resolvido (C2)** — evento (vistoria fechada) + sob demanda + job diário (`perfil-equipamento.md` §5) |
| A3 | Listagem `GET /api/inspections` (histórico do operador) entra na v1? | Sim — superfície mínima do dashboard |
| A4 | Recurso do perfil em `GET /api/equipment/:id/profile` ou embutido no `/:id`? | **Resolvido** — endpoint próprio (entidade consolidada separada, ADR-0002) |
| A5 | Campos públicos exatos do dossiê + base legal LGPD (D5) | **Resolvido** — gate F1 (`contracts-canonicos.md` §7.1): default C13 aprovado; base legal = legítimo interesse + consentimento do titular na emissão do Selo. Matriz de estados e DTO em §10.6 |
| A6 | `evidenceConfidence` pós-pivô: a fórmula determinística do defog §3.1 é compatível com o Gemini decision maker? | **Resolvido (C7)** — fórmula determinística `evidence_confidence` aposentada como gate de revisão na v1; gate = fatos binários + `ai_confidence` (threshold **0,60** → `needs_human_review`) |
| A7 | `POST /api/seals/issue` (auto) entra em algum milestone? | **Resolvido** — não na v1 (D1: selo exige humano) |

---

## 13. Riscos e trade-offs

- **Contrato de saída do Gemini é a maior dependência externa** — `raw_response` versionado e guardado no snapshot para auditoria (ADR-0003).
- **Zod estrito + lista de campos proibidos** mitiga "cliente envia score pronto", mas exige manter a lista sincronizada com a rubrica (teste de contrato recomendado).
- **Rate limit e 404 genérico** protegem o dossiê de enumeração/abuso, com custo de UX (sem mensagem de "token inválido").
- **CORS restrito** quebra consumo via outras origins em dev — usar `FRONTEND_ORIGIN` em vez de `*`.
- **Revisão humana obrigatória** cria gargalo operacional; auto-selo pós-v1 atrás de flag mitiga a longo prazo (D1).
- **Escopo de dados por query** exige disciplina: cada handler filtra por `ctx`; omitir o filtro vira vazamento cross-tenant.
- **Custo do Gemini live (dev/sandbox):** toda chamada REAL do modelo consome cota/pagamento. O limite de chamadas por execução (teto, estimativa prévia e confirmação antes de rodar) está registrado em `contracts-canonicos.md` §8.
