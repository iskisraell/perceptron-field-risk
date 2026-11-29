# Schema SQL — Modelo de dados 3NF equipment-first (pós-pivô)

> ⚠️ **Deprecação parcial (ADR-0005, 2026-08-26):** este documento descreve o modelo Postgres 3NF. Com o **Oracle First**, o modelo transacional migra para o schema `FR_*` do Oracle e as entidades de operação, horímetro, alertas, crosswalk e geofence entram nas slices S3–S5. Usar como contexto e contrato de negócio, não como fonte única de DDL.

> Documento vivo do rebuild. Base canônica: `docs/defog-synthesis.md` §2 (20 tabelas) + `docs/wayfinder/tickets/data-model-3nf.md`. Atualizado pelo pivô do motor (ADR-0001..0003, 2026-08-18): **Gemini é o decision maker**; score em 2 níveis (**score de vistoria** = evento · **perfil do equipamento** = ativo); saída estruturada **formato B**.
> Escopo deste arquivo: o **núcleo do pipeline** (identidade/tenant + vistoria + análise Gemini + snapshot + perfil + selo/QR + transversais). Tabelas preservadas do defog §2 fora do núcleo (`weather_snapshots`, `telemetry_snapshots`, `maintenance_records`, `insurance_policies`, `risk_alerts`) permanecem como estão no defog e entram na v1 conforme decisão do dono (§4.1 D13).

## 1. Princípios que o schema materializa

1. **Equipment-first** — `equipment` é o objeto segurado; `equipment.status`, `current_profile_id` e `current_seal_id` são **espelhos derivados**, nunca fonte.
2. **Gemini decide o score; o backend é guardião de fatos** — `gemini_analyses` é a **fonte** do score de vistoria (formato B). O guardião **não compõe pesos**: veta por fato binário (anti-fraude, sanidade, estado, idempotência, imutabilidade) e materializa o veto em `score_snapshots.guardian_verdicts` + transições de status.
3. **Score em 2 níveis** — `score_snapshots` guarda o score de vistoria (evento, imutável, hash chain por equipamento); `equipment_profiles` guarda o perfil do equipamento (ativo, veredito que sustenta o Selo). **Elegibilidade do Selo é propriedade do perfil** (CONTEXT.md), não da vistoria.
4. **Formato B versionado** — `raw_response` (JSONB) preserva o structured output integral (raciocínio à mostra, ADR-0003); colunas tipadas promovem o contrato top-level para consulta/filtro; `rubric_version`/`config_hash` versionam prompt/schema (evolução P7).
5. **Imutabilidade em 3 camadas** — append-only (trigger `RAISE EXCEPTION` + RLS), integridade por linha (`row_hash`/`sha256`), hash chain por equipamento (`prev_hash`).
6. **Idempotência** — `client_request_id UNIQUE` (inspeção), `upload_id UNIQUE` (evidência), `request_id UNIQUE` (decisão), `idempotency_keys` (header `Idempotency-Key`), `(handler, event_id) UNIQUE` (webhook).
7. **Fotos nunca no Postgres** — S3 privado + CloudFront signed URL; o `id` uuidv7 da evidência é o `s3_key`. **Bytes não entram no banco.**
8. **LGPD** — EXIF bruto morre no device (strip-all); persiste-se apenas o **declarado** (`exif_declared`, `sidecar_json`). Enums/classificação em **ASCII** (`CRITICO`, `MODERADO`); rótulo acentuado é responsabilidade da UI.
9. **Clerk é identidade + claim; o banco é dono das relações** — `users.clerk_id UNIQUE` (espelho), FKs da app referenciam `users.id`.

## 2. Visão geral das entidades

| Entidade | Papel |
|---|---|
| `users`, `organizations`, `organization_memberships`, `farms` | Espinha de identidade/tenant (defog §1.2–1.3). `users.role` é espelho do claim Clerk. |
| `equipment` | Objeto segurado; `status` deriva do workflow de equipamento. |
| `inspections` | **Agregador central** (substitui a GOD table `inspection_events`); `client_request_id UNIQUE` = idempotência offline. |
| `inspection_checklist_items` + `checklist_items_catalog` | Checklist binário da vistoria × catálogo da rubrica (referência; pesos **informativos**, nunca compõem score). |
| `evidence_assets` | Fotos (uuidv7 = s3_key; sha256/phash/exif_declared; sem bytes). |
| `gemini_analyses` | **Fonte do score de vistoria** (formato B): raw JSON + model/version + finishReason + riskScore + fatores + divergências + ai_confidence + auditoria P3 (prompt_version, schema_version, generation_config, photo_hashes). |
| `score_snapshots` | Ledger imutável 1:1 da vistoria aceita pelo guardião; `row_hash`/`prev_hash` (hash chain por equipamento); sem UPDATE/DELETE. |
| `equipment_profiles` | **Perfil do equipamento** (ativo, ADR-0002): veredito consolidado das últimas N vistorias; `seal_eligible` aqui. |
| `reviewer_decisions` | Decisão humana auditável; `UNIQUE(inspection_id)` + `request_id UNIQUE`. |
| `seals` + `qr_tokens` | Certificado CPC + QR opaco (só hash do token). |
| `dossier_access_logs` | Log de acesso ao Dossiê público (LGPD). |
| `sompo_access_assignments` | Conexão Sompo × fazenda/portfólio/equipamento (escopo do revisor). |
| `audit_log` | Transições/vetos/decisões (correlação `request_id`). |
| `idempotency_keys` | Padrão `Idempotency-Key` em POSTs de mutação. |
| `webhook_events` | Idempotência de webhooks (Clerk). |

## 3. Enums dos workflows de status

### 3.1 `inspection_status` — o pipeline da vistoria (por evento)

```
DRAFT ──▶ SUBMITTED ──▶ PROCESSING ──▶ PENDING_REVIEW ──▶ APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED
            │ falha upload        │ pós-Gemini (guardião)
            ▼                     ▼
     FAILED_UPLOAD          PROCESSING_FAILED        ──▶ (fechado) ──▶ SUPERSEDED
```

| Transição | Disparo | Dono |
|---|---|---|
| `DRAFT → SUBMITTED` | envio manual OU drenagem da fila offline | Device / RURAL_USER |
| `SUBMITTED → PROCESSING` | worker BullMQ pega o job | Backend |
| `SUBMITTED → FAILED_UPLOAD` | falha de upload (retry manual/auto) | Backend |
| `PROCESSING → PENDING_REVIEW` | gatilho de revisão (v1: divergência checklist×visão, `needs_human_review`, falha crítica, anti-fraude) | Guardião + política |
| `PROCESSING → PROCESSING_FAILED` | Gemini malformado / sanidade falhou após N retries | Guardião |
| `PENDING_REVIEW → APPROVED_SEAL \| REJECTED \| RE_INSPECTION_REQUESTED` | decisão do revisor | SOMPO_REVIEWER |
| `* fechado → SUPERSEDED` | nova inspeção decidida para o mesmo equipamento | Backend |
| `RE_INSPECTION_REQUESTED → DRAFT` | nova vistoria (nova inspeção, id novo) | RURAL_USER |

**Gatilhos de revisão humana — decididos pelo guardião (nunca pelo LLM):** `criticalFailuresCount ≥ 1` · serial não autêntico · phash duplicado/Hamming > 2 · GPS do sidecar diverge do declarado · `ai_confidence` do Gemini **< 0,60** (threshold canônico, C7) · `riskScore ≥ 70`. A fórmula determinística `evidence_confidence` (defog D6) está **aposentada como gate na v1** (C7): o gate usa fatos binários + `ai_confidence`. Todo selo da v1 exige decisão humana (D1); auto-selo é pós-v1 atrás de flag.

### 3.2 `equipment_status` — o perfil que sustenta o Selo (derivado)

```
NEEDS_INITIAL_INSPECTION ──1ª inspeção submetida──▶ PENDING_REVIEW
      ▲                                                │
      │ (sem inspeção válida)                          ▼ (decisão do revisor)
 SEAL_EXPIRED ◀──valid_until vence (job diário)── APPROVED_SEAL  ├─▶ APPROVED_SEAL
      │                                                           ├─▶ REJECTED
      └──re-inspeção nova── PENDING_REVIEW                        └─▶ RE_INSPECTION_REQUESTED
```

`SEAL_EXPIRED` é estado proposto (defog §1.4): job diário expira selo com `valid_until` vencido; o equipamento volta a precisar de re-inspeção. Unifica `REQUIRE_REINSPECTION` e `RE_INSPECTION_REQUESTED` do protótipo.

### 3.3 Enums secundários (CHECK, não tipo nativo)

| Coluna | Valores |
|---|---|
| `evidence_assets.status` | `QUEUED → ANALYZING → DONE` · `→ FAILED` (retry ≤N) · `→ NEEDS_REVIEW → DONE \| FAILED`. **`NEEDS_REVIEW` (evidência) ≠ `PENDING_REVIEW` (inspeção)** |
| `evidence_assets.slot` | `FRONT_VIEW` · `LATERAL_VIEW` · `SERIAL_PLATE` |
| `evidence_assets.declared_quality` | `GOOD` · `USABLE` · `POOR` |
| `gemini_analyses.classification` / `score_snapshots.classification` / `equipment_profiles.asset_classification` | `BAIXO` · `MODERADO` · `ALTO` · `CRITICO` |
| `gemini_analyses.finish_reason` / `equipment_profiles.finish_reason` | `OK` · `MAX_TOKENS` · `SAFETY` · `RECITATION` · `OTHER` |
| `reviewer_decisions.decision` | `APPROVED_SEAL` · `REJECTED` · `RE_INSPECTION_REQUESTED` |
| `seals.status` | `DRAFT → ACTIVE` · `→ EXPIRED` · `→ SUPERSEDED` · `→ REVOKED` |
| `sompo_access_assignments.scope_type` | `FARM` · `PORTFOLIO` · `EQUIPMENT` |
| `equipment_profiles.trend` | `MELHORANDO` · `PIORANDO` · `ESTAVEL` · `INSUFICIENTE` |

> **Decisão de modelagem:** os dois workflows de status (o que a app faz `switch` de verdade) usam **enum nativo Postgres**; os demais usam **CHECK**. Trade-off documentado em §8/§10: adicionar valor a enum nativo exige `ALTER TYPE ... ADD VALUE` (não roda em transação no PG < 12 e locka o tipo). Se a evolução de status for frequente, trocar para CHECK é a saída.

## 4. DDL Postgres

> Alvo: Postgres 15+. Os `id` são **uuidv7 gerados no app** (obrigatório em `evidence_assets`, onde o id é o `s3_key` e precisa existir **antes** do presigned PUT). Alternativa: extensão `pg_uuidv7` para `DEFAULT uuid_generate_v7()` — ver §10.

### 4.0 Tipos de status (workflows)

```sql
CREATE TYPE inspection_status AS ENUM (
  'DRAFT', 'SUBMITTED', 'PROCESSING', 'PENDING_REVIEW',
  'APPROVED_SEAL', 'REJECTED', 'RE_INSPECTION_REQUESTED',
  'FAILED_UPLOAD', 'PROCESSING_FAILED', 'SUPERSEDED'
);

CREATE TYPE equipment_status AS ENUM (
  'NEEDS_INITIAL_INSPECTION', 'PENDING_REVIEW', 'APPROVED_SEAL',
  'REJECTED', 'RE_INSPECTION_REQUESTED', 'SEAL_EXPIRED'
);
```

### 4.1 Identidade e tenant (espinha — defog §1.2/§1.3)

```sql
CREATE TABLE users (
  id            uuid PRIMARY KEY,            -- uuidv7 (app)
  clerk_id      text NOT NULL UNIQUE,        -- identidade Clerk (webhook sync)
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  role          text NOT NULL CHECK (role IN ('RURAL_USER','SOMPO_REVIEWER','DATA_ADMIN_DEMO')),
  active        boolean NOT NULL DEFAULT true,
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
-- role = espelho do claim Clerk (public_metadata). Autoridade = Clerk; webhook propaga.
-- FKs da app referenciam users.id (nunca clerk_id). Ver §7.

CREATE TABLE organizations (
  id           uuid PRIMARY KEY,
  type         text NOT NULL CHECK (type IN ('SOMPO','FARM','COOPERATIVA')),  -- COOPERATIVA reservada (pós-v1)
  name         text NOT NULL,
  cnpj         text NOT NULL UNIQUE,
  clerk_org_id text,                          -- mapeia Clerk Organizations apenas se adotado (D8: não usar na v1)
  status       text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED')),
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE organization_memberships (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  user_id         uuid NOT NULL REFERENCES users(id),
  role            text NOT NULL CHECK (role IN ('OWNER','ADMIN','REVIEWER','MEMBER','VIEWER')),
  status          text NOT NULL DEFAULT 'INVITED' CHECK (status IN ('INVITED','ACTIVE','REMOVED')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);

CREATE TABLE farms (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES organizations(id),
  name            text NOT NULL,
  city            text,
  uf              char(2),
  region          text,
  cep             text,
  lat             numeric(10,7) CHECK (lat BETWEEN -90 AND 90),
  lng             numeric(10,7) CHECK (lng BETWEEN -180 AND 180),
  active          boolean NOT NULL DEFAULT true,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX farms_org_idx ON farms (organization_id);
```

### 4.2 `equipment` — o objeto segurado

```sql
CREATE TABLE equipment (
  id                    uuid PRIMARY KEY,
  organization_id       uuid NOT NULL REFERENCES organizations(id),   -- denorm p/ tenancy
  current_farm_id       uuid REFERENCES farms(id),                    -- NULL até ser alocado a uma fazenda
  name                  text NOT NULL,
  type                  text NOT NULL,          -- vocabulário sugerido: TRATOR | COLHEDORA | PULVERIZADOR | PLANTADEIRA | ...
  make                  text NOT NULL,
  model                 text NOT NULL,
  serial_number         text NOT NULL UNIQUE,
  fabrication_year      int  NOT NULL CHECK (fabrication_year BETWEEN 1950 AND 2100),
  total_operating_hours numeric(10,1),
  operation_mode_default text NOT NULL DEFAULT 'CAMPO' CHECK (operation_mode_default IN ('CAMPO','TRANSPORTE')),
  status                equipment_status NOT NULL DEFAULT 'NEEDS_INITIAL_INSPECTION',
  current_profile_id    uuid REFERENCES equipment_profiles(id),   -- espelho derivado (ver 4.9)
  current_seal_id       uuid REFERENCES seals(id),                -- espelho derivado (ver 4.10)
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX equipment_org_idx    ON equipment (organization_id);
CREATE INDEX equipment_farm_idx   ON equipment (current_farm_id);
CREATE INDEX equipment_status_idx ON equipment (status);
-- NOTA 1: NÃO há coluna latest_risk_score/latest_evidence_confidence. O score do ativo vive em
-- equipment_profiles.asset_score (C1: NUNCA profile_score nem riskScore — ADR-0002 rejeitou o
-- espelho do protótipo como fonte). Se a consulta de ranking precisar de denorm, ler via
-- equipment.current_profile_id → equipment_profiles.asset_score.
-- NOTA 2 (ordenação do script): as FKs current_profile_id/current_seal_id apontam para tabelas
-- criadas depois (§4.8 e §4.10). No script de migração, criar `equipment` SEM essas FKs e adicioná-las
-- via ALTER TABLE após `equipment_profiles` e `seals` existirem:
--   ALTER TABLE equipment ADD CONSTRAINT equipment_current_profile_fk
--     FOREIGN KEY (current_profile_id) REFERENCES equipment_profiles(id);
--   ALTER TABLE equipment ADD CONSTRAINT equipment_current_seal_fk
--     FOREIGN KEY (current_seal_id) REFERENCES seals(id);
```

### 4.3 `inspections` — agregador central (idempotência offline)

```sql
CREATE TABLE inspections (
  id                uuid PRIMARY KEY,
  equipment_id      uuid NOT NULL REFERENCES equipment(id),
  farm_id           uuid NOT NULL REFERENCES farms(id),
  operator_id       uuid NOT NULL REFERENCES users(id),      -- RURAL_USER que capturou
  client_request_id text NOT NULL UNIQUE,                    -- gerado no device; idempotência da drenagem
  operation_mode    text CHECK (operation_mode IN ('CAMPO','TRANSPORTE')),
  status            inspection_status NOT NULL DEFAULT 'DRAFT',
  -- Contexto declarado pelo operador (inputs do Gemini — motor-spec §1.2)
  gps_lat           numeric(10,7) CHECK (gps_lat BETWEEN -90 AND 90),
  gps_lng           numeric(10,7) CHECK (gps_lng BETWEEN -180 AND 180),
  gps_accuracy_m    numeric(8,2),
  sidecar_json      jsonb NOT NULL,   -- {appId, userId, deviceId, gps, timestamp, serial} assinado no device
  context_json      jsonb,            -- contexto normalizado p/ Gemini: {weather_level, temp_c, humidity_pct,
                                      --   wind_speed_kmh, precipitation_mm, flood_risk, telemetry{...}, modo}
                                      -- Fonte: weather_snapshots/telemetry_snapshots (defog §2) resumidos aqui.
  -- Timestamp local do device ao concluir o wizard (offline-first) — C4
  occurred_at       timestamptz NOT NULL,    -- base do valid_until do selo (occurred_at + 12m, C4/D2);
                                             -- a janela do perfil ordena por occurred_at. Guardião valida
                                             -- plausibilidade (não no futuro além de skew; coerente com GPS/submitted_at).
  -- Timeline do pipeline
  started_at        timestamptz NOT NULL DEFAULT now(),
  submitted_at      timestamptz,
  processed_at      timestamptz,
  completed_at      timestamptz,
  failure_reason    text,             -- FAILED_UPLOAD / PROCESSING_FAILED (motivo auditável)
  superseded_by     uuid REFERENCES inspections(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inspections_equipment_idx ON inspections (equipment_id, created_at DESC);
CREATE INDEX inspections_status_idx    ON inspections (status) WHERE status = 'PENDING_REVIEW'; -- fila de review
CREATE INDEX inspections_operator_idx  ON inspections (operator_id);
CREATE INDEX inspections_farm_idx      ON inspections (farm_id);
-- Imutabilidade: trigger bloqueia UPDATE dos campos capturados após submitted_at (ver §5).
```

### 4.4 Checklist — itens da vistoria × catálogo da rubrica

```sql
CREATE TABLE checklist_items_catalog (
  item_code          text PRIMARY KEY,                 -- ex.: 'MAINTENANCE_UP_TO_DATE'
  label_pt           text NOT NULL,
  -- C6: item de checklist é DECLARADO → Eixo B OPERATIONAL_COMPLIANCE. Eixos A/C têm outras
  -- fontes (visão e ambiente); o CHECK mantém a taxonomia dos 3 eixos como referência.
  axis               text NOT NULL CHECK (axis IN ('PHYSICAL_CONDITION','OPERATIONAL_COMPLIANCE','CONTEXT')),
  is_critical_failure boolean NOT NULL DEFAULT false,  -- usado pelo GUARDIÃO p/ gatilho de revisão
  weight             int  NOT NULL DEFAULT 0,          -- REFERÊNCIA da rubrica (informativo). NUNCA compõe score
                                                        --   (ADR-0001: backend não compõe pesos; Gemini decide).
  active             boolean NOT NULL DEFAULT true,
  sort_order         int  NOT NULL DEFAULT 0
);

CREATE TABLE inspection_checklist_items (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inspection_id uuid NOT NULL REFERENCES inspections(id),
  item_code     text NOT NULL REFERENCES checklist_items_catalog(item_code),
  passed        boolean NOT NULL,                      -- passed=true = item OK (nunca booleano invertido)
  UNIQUE (inspection_id, item_code)
);
CREATE INDEX inspection_checklist_inspection_idx ON inspection_checklist_items (inspection_id);
```

### 4.5 `evidence_assets` — fotos (uuidv7 = s3_key; bytes nunca no Postgres)

```sql
CREATE TABLE evidence_assets (
  id               uuid PRIMARY KEY,            -- uuidv7 == s3_key. object_key derivado: inspections/{inspection_id}/{id}.{ext}
  inspection_id    uuid REFERENCES inspections(id),  -- NULL até a submissão vincular
  upload_id        text NOT NULL UNIQUE,        -- idempotência de upload (reusado no retry)
  slot             text NOT NULL CHECK (slot IN ('FRONT_VIEW','LATERAL_VIEW','SERIAL_PLATE')),
  content_type     text NOT NULL CHECK (content_type IN ('image/jpeg','image/webp','image/png','image/heic')),
  size_bytes       bigint NOT NULL CHECK (size_bytes > 0),
  sha256           char(64) NOT NULL,            -- sha256(bytes do arquivo) — integridade
  phash            text NOT NULL,                -- perceptual hash (Hamming ≤ 2 = duplicada) — anti-fraude
  exif_declared    jsonb,                        -- metadados DECLARADOS no device (GPS, timestamp, device).
                                                 --   EXIF bruto morre no device (LGPD); nada de bytes aqui.
  declared_quality text NOT NULL CHECK (declared_quality IN ('GOOD','USABLE','POOR')),
  status           text NOT NULL DEFAULT 'QUEUED'
                   CHECK (status IN ('QUEUED','ANALYZING','DONE','FAILED','NEEDS_REVIEW')),
  analysis_attempts int NOT NULL DEFAULT 0,
  analyzed_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX evidence_sha256_idx      ON evidence_assets (sha256);
CREATE INDEX evidence_phash_idx       ON evidence_assets (phash);
CREATE UNIQUE INDEX evidence_slot_uni ON evidence_assets (inspection_id, slot) WHERE inspection_id IS NOT NULL;
CREATE INDEX evidence_inspection_idx  ON evidence_assets (inspection_id);
-- Append-only (ver §5).
```

### 4.6 `gemini_analyses` — FONTE do score de vistoria (formato B)

> A escrita acontece quando o Gemini responde, **antes** do guardião. O guardião valida sanidade; se vetar, a linha permanece para auditoria e a inspeção vai a `PROCESSING_FAILED` (sem snapshot). Se aceitar, `score_snapshots` referencia esta linha. Campos de auditoria P3 (`prompt_version`, `schema_version`, `generation_config`, `photo_hashes`) espelham o snapshot (C5).

```sql
CREATE TABLE gemini_analyses (
  id                   uuid PRIMARY KEY,
  inspection_id        uuid NOT NULL REFERENCES inspections(id),
  attempt              int  NOT NULL DEFAULT 1,          -- retry pós-falha incrementa
  model                text NOT NULL,                    -- ex.: 'gemini-3.7-flash'
  model_version        text,                             -- versão reportada pelo provider
  finish_reason        text NOT NULL CHECK (finish_reason IN ('OK','MAX_TOKENS','SAFETY','RECITATION','OTHER')),
  -- Contrato top-level do formato B (colunas tipadas p/ consulta/filtro/ranking)
  risk_score           int  NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  classification       text NOT NULL CHECK (classification IN ('BAIXO','MODERADO','ALTO','CRITICO')),
  ai_confidence        numeric(3,2) NOT NULL CHECK (ai_confidence BETWEEN 0 AND 1),
  needs_human_review   boolean NOT NULL DEFAULT false,
  recommendation       text,
  -- Partes estruturadas/variáveis do formato B (JSONB — evoluem com a rubrica, P7)
  axis_factors         jsonb NOT NULL,   -- {physical_condition:{verdict,factors[],observations[]},
                                         --  operational_compliance:{...}, context:{...}}
                                         -- factors[] = códigos estáveis do Anexo A da rubrica (C11)
  divergence           jsonb NOT NULL DEFAULT '[]',      -- divergências checklist × visão (guardião de conflitos)
  evidence_flags       jsonb NOT NULL DEFAULT '[]',
  photo_quality        jsonb,            -- por slot (GOOD/USABLE/POOR reportado pelo modelo)
  -- Rastreabilidade do julgamento (ADR-0003 / P3 / C5)
  raw_response         jsonb NOT NULL,   -- structured output INTEGRAL como veio do modelo (o raciocínio vira trilha)
  prompt_hash          text,             -- SHA-256 do prompt resolvido (reprodutibilidade)
  prompt_version       text NOT NULL,    -- ex.: 'vistoria-v1' (versão do prompt, C10)
  schema_version       text NOT NULL,    -- ex.: 'format-b.1' (versão do schema JSON)
  rubric_version       text NOT NULL,    -- semver da rubrica (ex.: '1.0.0') — C10
  generation_config    jsonb,            -- {temperature, topP, seed} usados na chamada (P3)
  photo_hashes         jsonb,            -- {front_view, lateral_view, serial_plate} → sha256 (P3)
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (inspection_id, attempt)
);
CREATE INDEX gemini_inspection_idx ON gemini_analyses (inspection_id);
-- Append-only (ver §5).
```

### 4.7 `score_snapshots` — ledger imutável 1:1 da vistoria aceita

```sql
CREATE TABLE score_snapshots (
  id                    uuid PRIMARY KEY,
  inspection_id         uuid NOT NULL UNIQUE REFERENCES inspections(id),   -- 1 snapshot / vistoria
  gemini_analysis_id    uuid NOT NULL REFERENCES gemini_analyses(id),      -- proveniência do score
  -- Score de vistoria aceito (espelho do que o Gemini decidiu + veto do guardião)
  risk_score            int  NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  classification        text NOT NULL CHECK (classification IN ('BAIXO','MODERADO','ALTO','CRITICO')),
  axis_factors          jsonb NOT NULL,      -- espelho do eixo aceito (leitura sem re-parsing do raw)
  divergence            jsonb NOT NULL DEFAULT '[]',
  evidence_flags        jsonb NOT NULL DEFAULT '[]',
  recommendation        text,
  ai_confidence         numeric(3,2) NOT NULL CHECK (ai_confidence BETWEEN 0 AND 1),
  needs_human_review    boolean NOT NULL DEFAULT false,    -- flag do Gemini (nunca decide score)
  -- Veredito do GUARDIÃO (fatos binários; nunca pesos)
  guardian_verdicts     jsonb NOT NULL DEFAULT '[]',  -- ex.: ['CRITICAL_FAILURE','PHASH_DUPLICATE','GPS_DIVERGENT',
                                                      --        'SERIAL_MISMATCH'] (LOW_EVIDENCE_CONFIDENCE removido — C7)
  guardian_review_required boolean NOT NULL DEFAULT false,
  critical_failures_count  int  NOT NULL DEFAULT 0 CHECK (critical_failures_count >= 0),
  -- aposentado como gate de revisão na v1 (C7/defog D6); mantido apenas como fato registrado
  -- para auditoria — o gate usa fatos binários + ai_confidence (threshold 0.60).
  evidence_confidence  numeric(4,2) CHECK (evidence_confidence BETWEEN 0 AND 1),
  -- Hash chain por equipamento + versionamento da rubrica (P3 / C5)
  row_hash              text NOT NULL,       -- sha256(serialização canônica da linha)
  prev_hash             text,                -- row_hash do snapshot anterior do MESMO equipment (NULL = 1º)
  prompt_hash           text,                -- SHA-256 do prompt resolvido (reprodutibilidade)
  prompt_version        text NOT NULL,       -- ex.: 'vistoria-v1' (C10)
  schema_version        text NOT NULL,       -- ex.: 'format-b.1'
  rubric_version        text NOT NULL,       -- semver da rubrica (ex.: '1.0.0') — C10
  generation_config     jsonb,               -- {temperature, topP, seed} (P3)
  photo_hashes          jsonb,               -- {front_view, lateral_view, serial_plate} → sha256 (P3)
  config_hash           text,                -- hash do motor_config (thresholds de revisão/eligibilidade)
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gemini_analysis_id)
);
CREATE INDEX score_snapshots_equipment_chain_idx ON score_snapshots (inspection_id, created_at DESC);
-- Imutabilidade: trigger bloqueia UPDATE/DELETE (ver §5).
-- NOTA: NÃO há seal_eligible aqui — elegibilidade do Selo é propriedade do PERFIL (equipment_profiles), CONTEXT.md.
```

### 4.8 `equipment_profiles` — o perfil do equipamento (ativo, ADR-0002)

```sql
CREATE TABLE equipment_profiles (
  id                   uuid PRIMARY KEY,
  equipment_id         uuid NOT NULL REFERENCES equipment(id),
  -- Idempotência / re-computo (C2)
  recompute_reason     text NOT NULL,        -- SNAPSHOT_CLOSED | MANUAL_READ | DAILY_JOB (P5)
  recompute_key        text NOT NULL UNIQUE, -- sha256(window inspection_ids + reason) → idempotência
  config_hash          text NOT NULL,        -- hash do motor_config (N, dias, mínimos) — C2
  profile_version      text NOT NULL,        -- schema/rubrica do perfil (ex.: 'perfil-v1') — C10 (NÃO rubric_version)
  -- Janela aplicada (C2): {included_count, min_at, max_at, pending_review_count}
  window               jsonb NOT NULL,
  -- Veredito do ativo (consolidado das últimas N vistorias pelo Gemini)
  asset_score          int  NOT NULL CHECK (asset_score BETWEEN 0 AND 100),       -- C1: NUNCA profile_score nem riskScore
  asset_classification text NOT NULL CHECK (asset_classification IN ('BAIXO','MODERADO','ALTO','CRITICO')),
  trend                text NOT NULL CHECK (trend IN ('MELHORANDO','PIORANDO','ESTAVEL','INSUFICIENTE')),
  verdict_json         jsonb NOT NULL,       -- saída completa do perfil (formato §4 do perfil-equipamento.md)
  seal_eligible        boolean NOT NULL DEFAULT false,   -- ELEGIBILIDADE DO SELO (propriedade do perfil; C12/ADR-0002)
  ai_confidence        numeric(3,2) CHECK (ai_confidence BETWEEN 0 AND 1),
  needs_human_review   boolean NOT NULL DEFAULT false,
  model                text NOT NULL,
  model_version        text NOT NULL,   -- canônico (contracts-canonicos §2.3)
  finish_reason        text CHECK (finish_reason IN ('OK','MAX_TOKENS','SAFETY','RECITATION','OTHER')),
  row_hash             text NOT NULL UNIQUE,
  prev_hash            text,                 -- encadeia o perfil anterior do MESMO equipment
  superseded_by        uuid,                 -- workflow: antigo vigente → novo (append-only; única coluna mutável)
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX equipment_profiles_one_current ON equipment_profiles (equipment_id)
  WHERE superseded_by IS NULL;               -- no máximo 1 perfil vigente por equipamento
CREATE INDEX equipment_profiles_equipment_idx ON equipment_profiles (equipment_id, created_at DESC);
-- Append-only (ver §5). equipment.current_profile_id é atualizado na mesma TX que insere o perfil.
-- Re-computo: a cada vistoria fechada (evento) + sob demanda + job diário (P5 — ver perfil-equipamento.md §5).
```

### 4.9 `reviewer_decisions` — decisão humana auditável

```sql
CREATE TABLE reviewer_decisions (
  id                uuid PRIMARY KEY,
  inspection_id     uuid NOT NULL UNIQUE REFERENCES inspections(id),   -- UNIQUE(inspection_id): não duplica (bug do protótipo)
  reviewer_id       uuid NOT NULL REFERENCES users(id),                -- identidade AUTENTICADA (SOMPO_REVIEWER)
  request_id        text NOT NULL UNIQUE,                              -- idempotência da decisão
  decision          text NOT NULL CHECK (decision IN ('APPROVED_SEAL','REJECTED','RE_INSPECTION_REQUESTED')),
  comments          text NOT NULL,          -- obrigatório; recusa/re-inspeção exige comentário (CHECK abaixo)
  evidence_reviewed uuid[] NOT NULL DEFAULT '{}',   -- ids de evidence_assets revistos
  decision_hash     text NOT NULL,          -- não-repúdio da decisão (encadeado)
  decided_at        timestamptz NOT NULL DEFAULT now(),
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (decision = 'APPROVED_SEAL' OR length(trim(comments)) > 0)
);
CREATE INDEX reviewer_decisions_reviewer_idx ON reviewer_decisions (reviewer_id);
-- Append-only (ver §5).
```

### 4.10 `seals` + `qr_tokens` — certificado CPC + QR opaco

```sql
CREATE TABLE seals (
  id                   uuid PRIMARY KEY,
  equipment_id         uuid NOT NULL REFERENCES equipment(id),
  inspection_id        uuid NOT NULL REFERENCES inspections(id),     -- vistoria de origem
  score_snapshot_id    uuid NOT NULL UNIQUE REFERENCES score_snapshots(id),
  equipment_profile_id uuid REFERENCES equipment_profiles(id),       -- perfil que qualificou (nullable p/ D1)
  reviewer_decision_id uuid REFERENCES reviewer_decisions(id),       -- NULL = auto (pós-v1)
  status               text NOT NULL DEFAULT 'DRAFT'
                       CHECK (status IN ('DRAFT','ACTIVE','EXPIRED','SUPERSEDED','REVOKED')),
  emitted_at           timestamptz,
  valid_until          timestamptz,          -- = occurred_at da vistoria + 12m (C4/D2); não da emissão
  issued_by            text NOT NULL,        -- 'MOTOR_AUTO' | clerk user id
  override_by_human    boolean NOT NULL DEFAULT false,
  override_reason      text,                 -- obrigatório quando override_by_human
  revocation_reason    text,                 -- obrigatório quando status='REVOKED'
  revoked_at           timestamptz,
  revoked_by           text,                 -- 'SYSTEM' | clerk user id
  token_hash           text NOT NULL UNIQUE, -- sha256(token opaco) — token CRU devolvido 1x na emissão
  seal_hash            text NOT NULL UNIQUE, -- não-repúdio do certificado
  prev_seal_hash       text,
  seal_signature       text,                 -- Ed25519 server-side (D14; chave KMS/Secret Manager)
  created_at           timestamptz NOT NULL DEFAULT now(),
  UNIQUE (equipment_id, score_snapshot_id)
);
-- Invariante "no máximo 1 selo ATIVO por equipamento":
CREATE UNIQUE INDEX seals_one_active ON seals (equipment_id) WHERE status = 'ACTIVE';
CREATE INDEX seals_equipment_idx ON seals (equipment_id, status);

CREATE TABLE qr_tokens (
  id         uuid PRIMARY KEY,
  seal_id    uuid NOT NULL REFERENCES seals(id),
  token_hash text NOT NULL UNIQUE,    -- sha256(token opaco). NUNCA o token cru (defog §4.3)
  active     boolean NOT NULL DEFAULT true,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX qr_tokens_seal_idx ON qr_tokens (seal_id);
-- Append-only: histórico de QR rotáveis; rotação cria nova linha e revoga a anterior.
```

### 4.11 `dossier_access_logs` — log de acesso público (LGPD)

```sql
CREATE TABLE dossier_access_logs (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seal_id     uuid REFERENCES seals(id),
  token_hash  text NOT NULL,                 -- correlaciona sem expor o token cru
  accessed_at timestamptz NOT NULL DEFAULT now(),
  ip_hash     text,                          -- hash do IP (nunca o IP cru)
  user_agent  text,
  result      text NOT NULL CHECK (result IN ('SERVED','NOT_FOUND','REVOKED','EXPIRED'))
);
CREATE INDEX dossier_access_seal_idx ON dossier_access_logs (seal_id, accessed_at DESC);
CREATE INDEX dossier_access_token_idx ON dossier_access_logs (token_hash, accessed_at DESC);
```

### 4.12 `sompo_access_assignments` — escopo do revisor

```sql
CREATE TABLE sompo_access_assignments (
  id               uuid PRIMARY KEY,
  sompo_org_id     uuid NOT NULL REFERENCES organizations(id),   -- org type='SOMPO'
  reviewer_user_id uuid NOT NULL REFERENCES users(id),           -- role SOMPO_REVIEWER
  scope_type       text NOT NULL CHECK (scope_type IN ('FARM','PORTFOLIO','EQUIPMENT')),
  farm_id          uuid REFERENCES farms(id),
  equipment_id     uuid REFERENCES equipment(id),
  status           text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ARCHIVED')),
  assigned_by      uuid REFERENCES users(id),                    -- SOMPO_ADMIN/DATA_ADMIN_DEMO
  assigned_at      timestamptz NOT NULL DEFAULT now(),
  -- Coerência do escopo: só o id correspondente ao scope_type pode ser preenchido
  CHECK (
    (scope_type = 'FARM'      AND farm_id IS NOT NULL AND equipment_id IS NULL) OR
    (scope_type = 'EQUIPMENT' AND equipment_id IS NOT NULL AND farm_id IS NULL) OR
    (scope_type = 'PORTFOLIO' AND farm_id IS NULL AND equipment_id IS NULL)       -- PORTFOLIO = org inteira (v1)
  )
);
CREATE UNIQUE INDEX sompo_access_active_uni ON sompo_access_assignments (reviewer_user_id, farm_id, equipment_id)
  WHERE status = 'ACTIVE';
-- Portfólio vazio (200, não 403) quando o revisor não tem assignment — resolvido na query, não no schema.
```

### 4.13 Transversais — `audit_log`, `idempotency_keys`, `webhook_events`

```sql
CREATE TABLE audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity_type  text NOT NULL,                -- ex.: 'inspections','score_snapshots','seals'
  entity_id    text NOT NULL,                -- uuid ou id de negócio como texto
  actor_id     uuid REFERENCES users(id),
  action       text NOT NULL CHECK (action IN
                 ('CREATE','UPDATE','DELETE','STATUS_CHANGE','DECISION','SYNC','VETO','SEAL_ISSUE','SEAL_REVOKE')),
  before       jsonb,
  after        jsonb,
  request_id   text,                         -- correlaciona com Idempotency-Key / client_request_id
  occurred_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_entity_idx ON audit_log (entity_type, entity_id, occurred_at DESC);
CREATE INDEX audit_request_idx ON audit_log (request_id);

CREATE TABLE idempotency_keys (
  key_hash       text PRIMARY KEY,            -- sha256 da Idempotency-Key em repouso (nunca a chave crua)
  resource_type  text NOT NULL,               -- ex.: 'inspections','reviewer_decisions','seals.issue','seals.revoke'
  resource_id    uuid,
  request_hash   text NOT NULL,               -- sha256(corpo) — mesma chave + corpo diferente → 409
  status         text NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS','COMPLETED')),
  response_status int,                        -- opcional: replay da resposta (mesma chave → mesmo resultado)
  response_body  jsonb,
  created_at     timestamptz NOT NULL DEFAULT now(),
  expires_at     timestamptz NOT NULL DEFAULT now() + interval '24 hours'
);

CREATE TABLE webhook_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  handler       text NOT NULL,                -- ex.: 'clerk.user.created', 'clerk.organizationMembership.created'
  event_id      text NOT NULL,                -- id do evento no provider
  payload       jsonb NOT NULL,
  status        text NOT NULL DEFAULT 'RECEIVED' CHECK (status IN ('RECEIVED','PROCESSED','FAILED')),
  received_at   timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  UNIQUE (handler, event_id)                  -- idempotência de webhook
);
```

## 5. Imutabilidade e hash chain (triggers ilustrativos)

### 5.1 Append-only (snapshots, evidências, análises, decisões, selos, QR, auditoria)

```sql
CREATE OR REPLACE FUNCTION block_update_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only: % em % não permitido', TG_OP, TG_TABLE_NAME;
END $$ LANGUAGE plpgsql;

-- Anexar a: evidence_assets, gemini_analyses, score_snapshots, equipment_profiles,
-- reviewer_decisions, seals, qr_tokens, dossier_access_logs, audit_log
-- CREATE TRIGGER <tbl>_append_only BEFORE UPDATE OR DELETE ON <tbl>
--   FOR EACH ROW EXECUTE FUNCTION block_update_delete();
```

`inspections` é caso especial: campos **capturados** (checklist, evidências, sidecar, GPS, modo) são imutáveis após `submitted_at`; campos de **workflow** (`status`, `submitted_at`, `processed_at`, `completed_at`, `failure_reason`, `superseded_by`) são transicionados pela máquina de estados.

```sql
CREATE OR REPLACE FUNCTION inspections_protect_captured() RETURNS trigger AS $$
BEGIN
  IF OLD.status <> 'DRAFT' THEN
    IF NEW.operation_mode IS DISTINCT FROM OLD.operation_mode
    OR NEW.gps_lat      IS DISTINCT FROM OLD.gps_lat
    OR NEW.gps_lng      IS DISTINCT FROM OLD.gps_lng
    OR NEW.gps_accuracy_m IS DISTINCT FROM OLD.gps_accuracy_m
    OR NEW.sidecar_json IS DISTINCT FROM OLD.sidecar_json
    THEN
      RAISE EXCEPTION 'campos capturados são imutáveis após submissão';
    END IF;
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

### 5.2 Hash chain por equipamento (`score_snapshots`)

O `row_hash` é calculado **no app** sobre uma **serialização canônica determinística** (colunas em ordem fixa, `key=value`, JSON canônico) — não sobre `NEW::text`, que varia com o tipo/versão do PG. O `prev_hash` (busca do último snapshot do mesmo equipamento) pode ser resolvido por trigger ou na mesma transação:

```sql
-- Ilustrativo: resolve prev_hash na inserção. O row_hash em si é app-side (canônico).
CREATE OR REPLACE FUNCTION score_snapshots_chain() RETURNS trigger AS $$
DECLARE
  v_equipment uuid;
  v_prev      text;
BEGIN
  SELECT equipment_id INTO v_equipment FROM inspections WHERE id = NEW.inspection_id;
  SELECT s.row_hash INTO v_prev
    FROM score_snapshots s
    JOIN inspections i ON i.id = s.inspection_id
   WHERE i.equipment_id = v_equipment
   ORDER BY s.created_at DESC
   LIMIT 1;
  NEW.prev_hash := v_prev;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
```

O mesmo padrão se aplica a `equipment_profiles` (chain por equipamento). `seals` encadeia via `prev_seal_hash`/`seal_hash` (defog §4.6).

### 5.3 RLS (recomendado, não obrigatório)

Habilitar RLS e políticas por escopo (org/farm/assignment) para que a regra "role gateia capacidade; banco gateia dados" tenha uma segunda linha de defesa além do `resolveContext` do middleware. Políticas de append-only reforçam os triggers (sem `UPDATE`/`DELETE` em snapshots para qualquer role). O DDL de políticas depende do `req.ctx` (Redis) e será detalhado no slice de auth (S03/S04).

## 6. Formato B — JSONB vs colunas tipadas

**Decisão:** contrato top-level do formato B vira **colunas tipadas**; a parte variável/evolutiva fica **JSONB**; o **raw integral** é sempre preservado em `gemini_analyses.raw_response`.

| Parte do formato B | Onde vive | Por quê |
|---|---|---|
| `riskScore` | `gemini_analyses.risk_score int CHECK 0..100` + `score_snapshots.risk_score` | ranking, filtros, checks de sanidade (veto), Dossiê |
| `classification` | `classification text CHECK (BAIXO/MODERADO/ALTO/CRITICO)` | filtro por faixa, portfólio |
| `ai_confidence` | `ai_confidence numeric(3,2) CHECK 0..1` | limiar de revisão (P6), ordenação da fila |
| `needs_human_review` | `needs_human_review boolean` | fila de review (nunca decide score) |
| `recommendation` | `recommendation text` | exibição |
| `axis.*` (verdict + observations) | `axis_factors jsonb` | estrutura evolui com a rubrica (P7) |
| `divergence[]` | `divergence jsonb` | guardião de conflitos; mudança de forma frequente |
| `evidence_flags[]` | `evidence_flags jsonb` | extensível |
| structured output integral | `raw_response jsonb NOT NULL` | trilha auditável do raciocínio (ADR-0003) |

**Exemplo do JSONB (formato B, motor-spec §1.2) que entra em `raw_response`/`axis_factors`:**

```json
{
  "riskScore": 62,
  "classification": "MODERADO",
  "axis": {
    "physical_condition":    { "verdict": "MODERADO", "factors": ["desgaste_moderado"], "observations": ["desgaste em esteira (observado)", "sem vazamento visível"] },
    "operational_compliance":{ "verdict": "ALTO",     "factors": ["manutencao_atrasada", "epi_ausente"], "observations": ["manutenção atrasada (declarado)", "EPI ausente (declarado)"] },
    "context":               { "verdict": "ATENCAO",  "factors": ["clima_atencao", "proximidade_agua"], "observations": ["chuva forte prevista", "proximidade de água"] }
  },
  "divergence": ["checklist declara sem vazamento, mas imagem sugere possível vazamento"],
  "evidence_flags": [],
  "ai_confidence": 0.84,
  "needs_human_review": false,
  "recommendation": "Manutenção preventiva recomendada antes do próximo ciclo."
}
```

> Regra do guardião: o JSON é validado no app com **Zod** (schema da rubrica versionado). `finish_reason != 'OK'`, `risk_score` fora de 0–100 ou JSON que não valida → `PROCESSING_FAILED` (sem snapshot). O `raw_response` é guardado **antes** da validação — falha também é trilha.

## 7. Como o `clerk user_id` mapeia

**Decisão:** tabela própria `users` com `clerk_id UNIQUE` (espelho). FKs da app (`operator_id`, `reviewer_id`, `actor_id`, `assigned_by`) referenciam **`users.id`** (uuidv7), nunca o `clerk_id` cru.

- Webhooks Clerk (`user.created`/`user.updated`, `organizationMembership.created/updated/deleted`) fazem **upsert idempotente** em `users` e `organization_memberships` (via `webhook_events` com `(handler, event_id) UNIQUE`).
- `users.role` é **espelho** do claim `public_metadata.role` (autoridade = Clerk). Se divergirem, reconciliação manual no Clerk Dashboard → webhook propaga.
- **Por que não FK direto em `clerk_id`:** o banco precisa de relacionamentos de negócio estáveis (orgs, farms, assignments) que independem do ciclo de vida do usuário no Clerk; `users.id` desacopla o domínio do provider de identidade e permite joins eficientes (uuid, sem index de texto).
- **Por que não Clerk Organizations (v1):** decisão D8 — o banco é dono do modelo de tenant; `organizations.clerk_org_id` fica reservado caso se adote depois.

## 8. Recomendação de ORM/pg driver

Contexto: Express 5 + TypeScript + Postgres 15 + migrations em dev local (Docker), com necessidade de enums, JSONB, índices parciais, triggers/RLS e hash chain.

| Critério | **Drizzle** | Prisma | node-postgres (`pg`) |
|---|---|---|---|
| Type-safety | Schema TS → tipos derivados | Codegen forte | Manual (zod/zapatos) |
| Migrations | `drizzle-kit` (SQL versionado, diff) | `prisma migrate` (shadow DB; drift) | `node-pg-migrate`/SQL cru |
| Índice parcial / enum / JSONB | Suporte nativo | Parcial (precisa raw SQL p/ índice parcial) | Total (SQL cru) |
| Triggers / RLS / funções | Via `sql\`\`` (escape) | Via raw SQL (fora do schema) | Total |
| Express 5 | OK | OK | OK |
| Curva / boilerplate | Leve, SQL-first | Pesado (CLI + engine) | Mínimo, mas tudo manual |

**Recomendação: Drizzle ORM** com driver `pg` (ou `postgres.js`), `drizzle-kit` para migrations em dev local e `zod` para validação do formato B na borda do guardião.

- **Por que Drizzle:** schema-as-code em TS (fonte única de tipos), `pgEnum`/`jsonb`/índice parcial de primeira classe, `$defaultFn` para uuidv7, e escape `sql\`\`` limpo para triggers/funções/RLS — exatamente os recursos que este schema exige. Migrations são SQL versionado (bom para auditoria e para o guardião).
- **Prisma rejeitado:** o modelo exige índice parcial (`seals_one_active`, `evidence_slot_uni`), RLS e triggers que o Prisma trata como raw SQL externo ao schema; drift em shadow DB e codegen pesado atrapalham mais do que ajudam num backend que é guardião de fatos.
- **node-postgres puro:** viável e com controle total, mas perde schema-as-code e segurança de tipos — aceitável só se a equipe preferir SQL cru e adotar `zod`/`zapatos` para tipar as linhas.
- **Validação do formato B:** `zod` com schema da rubrica versionado (espelhado em `rubric_version`/`config_hash`) — independente do ORM.

## 9. Seed / fixtures mínimas

1. **Tenant:** 1 org `SOMPO` + 1 org `FARM` + 1 `farms` (ex.: Araraquara/SP).
2. **Users (clerk_id placeholder)** — criados de verdade via webhook Clerk; o seed usa `clerk_id` fake marcado para reconciliação:
   - 1 FARM OWNER/ADMIN (claim `RURAL_USER`, membership `OWNER`)
   - 1 operador (membership `MEMBER`)
   - 1 revisor (claim `SOMPO_REVIEWER`, membership na SOMPO)
   - 1 `sompo_access_assignments` do revisor com `scope_type='FARM'` para a fazenda.
3. **`checklist_items_catalog`** — 8 itens sem jargão (defog §1.1 P2), com `axis` e `is_critical_failure`:

```sql
-- C6: todo item de checklist é DECLARADO → pertence ao Eixo B OPERATIONAL_COMPLIANCE (nunca
-- PHYSICAL_CONDITION/CONTEXT, que têm outras fontes — visão e ambiente). Criticalidade v1:
-- SECURE_LASHING=true, MAINTENANCE_UP_TO_DATE=true, NO_VISIBLE_LEAK=true (vazamento é crítico).
-- Defaults configuráveis em motor_config (is_critical_failure, weights informativos).
INSERT INTO checklist_items_catalog (item_code, label_pt, axis, is_critical_failure, weight, sort_order) VALUES
  ('MAINTENANCE_UP_TO_DATE','Manutenção preventiva em dia','OPERATIONAL_COMPLIANCE', true,  20, 1),
  ('TRAINED_OPERATOR',      'Operador habilitado/treinado',  'OPERATIONAL_COMPLIANCE', false, 15, 2),
  ('PROPER_STORAGE',        'Estocagem adequada',            'OPERATIONAL_COMPLIANCE', false, 10, 3),
  ('NO_VISIBLE_LEAK',       'Sem vazamento visível',         'OPERATIONAL_COMPLIANCE', true,  25, 4),
  ('PPE_PRESENT',           'EPI presente',                  'OPERATIONAL_COMPLIANCE', false, 15, 5),
  ('CLEAR_AREA',            'Área livre de obstáculos',      'OPERATIONAL_COMPLIANCE', false, 10, 6),
  ('SECURE_LASHING',        'Amarras/transporte seguro',     'OPERATIONAL_COMPLIANCE', true,  10, 7),
  ('DOCS_OK',               'Documentação em dia',           'OPERATIONAL_COMPLIANCE', false,  5, 8);
```

4. **`equipment`** — 2 ativos (`TRATOR`/`COLHEDORA`, serial UNIQUE, status `NEEDS_INITIAL_INSPECTION`).
5. **Fixture de demo/QA (opcional):** 1 `inspections` + 3 `evidence_assets` + 1 `gemini_analyses` (formato B do §6) + 1 `score_snapshots` (com `guardian_verdicts='[]'`) + 1 `equipment_profiles` — reutilizando os geradores determinísticos do `seed.ts` do protótipo (valores previsíveis para testes).
6. **Vazios por padrão:** `idempotency_keys`, `webhook_events`, `dossier_access_logs`, `qr_tokens`, `seals` começam vazios.

> O seed **não** cria `users` reais no Clerk — o fluxo é: bootstrap Sompo cria a FARM org via admin → convite Clerk → webhook popula `users`/`organization_memberships`. O seed local usa `clerk_id` fake apenas para o backend rodar sem Clerk (dev).

## 10. Perguntas em aberto (dono/orquestrador)

1. **P4 — formato do perfil do equipamento:** `equipment_profiles.verdict_json` está genérico (JSONB). Qual o contrato exato (score + tendência + elegibilidade + flags) e a janela N? A coluna não muda; o schema do JSON evolui com a rubrica.
2. **P5 — re-computo do perfil:** a cada vistoria decidida, job agendado ou sob demanda? Isso define se `equipment_profiles` recebe 1 linha por vistoria ou é reescrito (append-only mantém histórico — ver §5).
3. **P6 — limiares de revisão:** resolvido (C7) — `ai_confidence < 0,60` ⇒ `needs_human_review=true`; `evidence_confidence` aposentado como gate. Valor em `motor_config`/`config_hash`, não no DDL.
4. **D2 — base do `valid_until`:** resolvido (C4) — `occurred_at` (timestamp local do device ao concluir o wizard) é a base; `valid_until = occurred_at + 12m`. A janela do perfil ordena por `occurred_at`.
5. **D1/D3 — selo:** confirmar que na v1 todo selo exige decisão humana (auto-selo pós-v1 atrás de flag) e que `override` do revisor exige `override_reason` — o schema já acomoda ambos.
6. **D14 — chave Ed25519:** `seals.seal_signature` está reservada; decidir KMS vs Secret Manager e exposição JWKS.
7. **Clima/telemetria na v1:** o núcleo usa `inspections.context_json` (resumo). As tabelas `weather_snapshots`/`telemetry_snapshots` do defog §2 entram na v1 ou ficam só como input externo normalizado no `context_json`?
8. **`scope_type='PORTFOLIO'`:** não há entidade `portfolios`; a v1 trata PORTFOLIO como "toda a org" (`farm_id`/`equipment_id` NULL). Confirmar se precisa de tabela própria.
9. **Enum nativo vs CHECK:** este DDL usa enum nativo para os 2 workflows de status. Se a evolução de status for frequente, trocar para CHECK (migração mais simples).
10. **uuidv7:** gerado no app (obrigatório para `evidence_assets`, id = s3_key) ou extensão `pg_uuidv7` para DEFAULT? Afeta a DDL (não incluí extensão para o arquivo rodar sem deps).

## 11. Riscos e trade-offs

- **Enum nativo Postgres** dificulta adicionar valor de status (`ALTER TYPE ... ADD VALUE` fora de transação/lock). Alternativa CHECK documentada.
- **JSONB do formato B evolui com a rubrica:** colunas tipadas do top-level precisam de migration quando o contrato mudar; o `raw_response` preserva o histórico, mas a promoção a coluna exige cuidado (P7).
- **Hash chain app-side exige disciplina:** o `row_hash` canônico é responsabilidade da camada de escrita; o trigger ilustrado resolve só o `prev_hash`. Sem disciplina, quebra a verificação do Dossiê.
- **RLS + triggers aumentam a complexidade** de escrita/leitura; se a equipe adiar RLS, a imutabilidade fica dependente do trigger + da app (aceitável na v1, mas registrado).
- **Espelhos derivados** (`equipment.current_profile_id`, `current_seal_id`) podem divergir se a transação falhar — mitigar atualizando na **mesma TX** da emissão/perfil (padrão do defog §4.1).
- **`client_request_id` gerado no device** pode colidir com corpo diferente → 409 por design (não é erro de rede); o app deve tratar como "já existe".
- **Seed com `clerk_id` fake** exige reconciliação quando o Clerk real entrar; nunca commitar credenciais.
- **`scope_type='PORTFOLIO'` sem entidade** pode confundir a resolução de escopo do portfólio (query do defog §1.2) — alinhar com S03.
