# Contratos Canônicos — Sompo Field Risk (F1)

> **Fonte única de verdade** dos contratos do coração do motor (F1). Consolida as decisões **C1–C13** que eliminam as 13 contradições do design F1.
> Base: ADR-0001 (Gemini decision maker) · ADR-0002 (score em 2 níveis) · ADR-0003 (formato B) · `CONTEXT.md` (glossário).
> Este arquivo é a **referência para o F2** (fundação de código). Em caso de divergência entre qualquer outro doc de design e este arquivo, **este arquivo vence**.
>
> Artefatos espelho (mantidos consistentes por este contrato): `rubric-vistoria.md` · `perfil-equipamento.md` · `schema-sql.md` · `api-contract.md` · `openapi.yaml` · `prompts/gemini-vistoria-v1.md` · `prompts/gemini-perfil-v1.md` · `rubric-test-cases.md` · `motor-spec.md`.

---

## 1. Domínio Vistoria (evento, estágio 1)

### 1.1 Formato B — contrato do score de vistoria (ADR-0003)

O Gemini decide o score de **cada vistoria** (evento). Contrato JSON em **snake_case** (persistido em `gemini_analyses.raw_response`):

```jsonc
{
  "riskScore": 62,                // 0–100, decidido pelo modelo. Nome canônico DO EVENTO.
  "classification": "MODERADO",   // BAIXO | MODERADO | ALTO | CRITICO
  "axis": {
    "physical_condition":     { "verdict": "MODERADO", "factors": ["desgaste_moderado"], "observations": ["..."] },
    "operational_compliance": { "verdict": "ALTO",     "factors": ["manutencao_atrasada"], "observations": ["..."] },
    "context":                { "verdict": "ATENCAO",  "factors": ["clima_atencao"], "observations": ["..."] }
  },
  "divergence": ["..."],
  "evidence_flags": ["..."],
  "ai_confidence": 0.84,          // 0–1; nunca entra no riskScore
  "needs_human_review": false,    // proposta do modelo; backend pode forçar true (C7)
  "recommendation": "..."         // pt-BR
}
```

### 1.2 Enums do formato B (C9)

| Campo | Enum canônico |
|---|---|
| `classification` (vistoria) | `BAIXO` · `MODERADO` · `ALTO` · `CRITICO` |
| `axis.physical_condition.verdict` | `BAIXO` · `MODERADO` · `ALTO` · `CRITICO` |
| `axis.operational_compliance.verdict` | `BAIXO` · `MODERADO` · `ALTO` · `CRITICO` |
| `axis.context.verdict` (**ContextVerdict**) | `NORMAL` · `ATENCAO` · `CRITICO` — **não reusa** a classification (C9) |
| `axis.<eixo>.factors[]` | códigos estáveis do Anexo A da rubrica (`rubric-vistoria.md` §Anexo A) — **C11** |
| `evidence_flags[]` | `PHOTO_QUALITY_POOR_FRONT` · `..._LATERAL` · `..._SERIAL` · `PHOTO_MISSING` · `SERIAL_ILLEGIBLE` · `OBSTRUCTION` · `LOW_CONFIDENCE` · `CONTEXT_PARTIAL` |

### 1.3 Versões que a vistoria carrega (C10)

| Chave | Formato | Exemplo v1 |
|---|---|---|
| `rubric_version` | **semver** | `1.0.0` |
| `prompt_version` | slug do prompt | `vistoria-v1` |
| `schema_version` | slug do schema JSON | `format-b.1` |
| `model_version` | nome do modelo | `gemini-2.5-flash` |

> **Erro corrigido (C10):** `rubric_version` **nunca** é `vistoria-v1` — semver da rubrica; `vistoria-v1` é `prompt_version`.

### 1.4 Campos de auditoria do snapshot (C5)

Persistem em **`gemini_analyses`** E **`score_snapshots`**:

`prompt_version` · `schema_version` · `rubric_version` (semver) · `generation_config` jsonb `{temperature, topP, seed}` · `prompt_hash` (SHA-256 do prompt resolvido) · `photo_hashes` jsonb `{front_view, lateral_view, serial_plate}` · `config_hash` (hash do `motor_config`). Em `score_snapshots` somam-se `row_hash`/`prev_hash` (hash chain por equipamento).

### 1.5 Gate de revisão (C7 — `evidence_confidence` aposentado)

A fórmula determinística `evidence_confidence` (defog D6) está **aposentada como gate de revisão na v1**. O gate de `PENDING_REVIEW` usa **fatos binários** + `ai_confidence`:

- `criticalFailuresCount ≥ 1` (falha crítica declarada)
- `divergence[]` não-vazio (conflito checklist × visão)
- `riskScore ≥ 70` (classificação ALTO/CRITICO)
- serial não autêntico / phash duplicado (Hamming > 2) / GPS do sidecar diverge do declarado
- `ai_confidence < 0,60` ⇒ `needs_human_review=true` (threshold canônico, config-driven)

---

## 2. Domínio Perfil do Equipamento (ativo, estágio 2)

### 2.1 Contrato do perfil (C1) — formato canônico

O Gemini consolida as últimas N vistorias e emite o **veredito do ativo**. Contrato JSON em **snake_case** (persistido em `equipment_profiles.verdict_json`):

```jsonc
{
  "asset_score": 55,                  // 0–100, score do ATIVO. NUNCA riskScore nem profile_score (C1)
  "asset_classification": "MODERADO", // BAIXO | MODERADO | ALTO | CRITICO
  "trend": "PIORANDO",                // MELHORANDO | PIORANDO | ESTAVEL | INSUFICIENTE
  "trend_basis": "3 pontos (2025-11, 2026-03, 2026-08)",
  "axis_summary": {
    "physical_condition":     { "trend": "PIORANDO", "consistent": true,  "observations": ["..."] },
    "operational_compliance": { "trend": "ESTAVEL",  "consistent": false, "observations": ["..."] },
    "context":                { "trend": "ESTAVEL",  "consistent": true,  "observations": ["..."] }
  },
  "compliance": {
    "consistent": false,
    "consistent_axis": ["physical_condition", "context"],
    "inconsistent_axis": ["operational_compliance"],
    "observations": ["..."]
  },
  "history_flags": [
    { "code": "DIVERGENCE_RECURRENT", "severity": "CRITICAL", "detail": "...", "blocking": true }
  ],
  "seal": {
    "eligible": false,
    "reason": "divergência recorrente checklist×visão e rejeição recente",
    "blocking_flags": ["DIVERGENCE_RECURRENT"]
  },
  "recommendation": "...",
  "awaiting_review": false,
  "ai_confidence": 0.81,
  "needs_human_review": true
}
```

### 2.2 Enums do perfil (C1)

| Campo | Enum canônico |
|---|---|
| `asset_classification` | `BAIXO` · `MODERADO` · `ALTO` · `CRITICO` |
| `trend` | `MELHORANDO` · `PIORANDO` · `ESTAVEL` · `INSUFICIENTE` |
| `history_flags[].severity` | `INFO` · `WARNING` · `CRITICAL` |
| `history_flags[].blocking` | boolean — `true` = por si só impede elegibilidade |
| `seal.eligible` | boolean — recomendação do ativo |

> `asset_score` é a coluna/JSON canônico. `profile_score` e `riskScore` **não existem** no perfil (C1). `riskScore` permanece apenas como score de **vistoria** (evento).

### 2.3 DDL canônico de `equipment_profiles` (C2)

Fusão dos dois DDLs conflitantes (schema-sql e perfil-equipamento):

```sql
CREATE TABLE equipment_profiles (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(), -- uuidv7
  equipment_id          uuid NOT NULL REFERENCES equipment(id),
  recompute_reason      text NOT NULL,        -- SNAPSHOT_CLOSED | MANUAL_READ | DAILY_JOB
  recompute_key         text NOT NULL UNIQUE, -- sha256(window inspection_ids + reason) → idempotência
  config_hash           text NOT NULL,        -- hash do motor_config (N, dias, mínimos)
  profile_version       text NOT NULL,        -- ex.: 'perfil-v1' — NÃO rubric_version (C10)
  window                jsonb NOT NULL,       -- {included_count, min_at, max_at, pending_review_count}
  verdict_json          jsonb NOT NULL,       -- saída completa do perfil (contrato §2.1)
  asset_score           int  NOT NULL CHECK (asset_score BETWEEN 0 AND 100),
  asset_classification  text NOT NULL CHECK (asset_classification IN ('BAIXO','MODERADO','ALTO','CRITICO')),
  trend                 text NOT NULL CHECK (trend IN ('MELHORANDO','PIORANDO','ESTAVEL','INSUFICIENTE')),
  seal_eligible         boolean NOT NULL DEFAULT false,   -- C12: elegibilidade SÓ aqui
  ai_confidence         numeric(3,2) CHECK (ai_confidence BETWEEN 0 AND 1),
  needs_human_review    boolean NOT NULL DEFAULT false,
  model                 text NOT NULL,
  model_version         text NOT NULL,
  finish_reason         text CHECK (finish_reason IN ('OK','MAX_TOKENS','SAFETY','RECITATION','OTHER')),
  row_hash              text NOT NULL UNIQUE,
  prev_hash             text,                 -- encadeia o perfil anterior do MESMO equipment
  superseded_by         uuid,                 -- workflow: antigo vigente → novo
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX equipment_profiles_one_current ON equipment_profiles (equipment_id)
  WHERE superseded_by IS NULL;                -- no máximo 1 perfil vigente por equipamento
```

### 2.4 Versão do perfil (C10)

O perfil carrega **`profile_version`** (ex.: `perfil-v1`). Cada vistoria da janela carrega sua `rubric_version` (semver) + `prompt_version`. Mudança de rubrica de perfil → novo `profile_version`; não se re-supera o histórico (P7).

### 2.5 Input do perfil (C11)

Cada vistoria da janela entra no payload do perfil com `factors[]` por eixo (códigos estáveis do Anexo A da rubrica), além de `verdict` + `observations`. `gemini_analyses.axis_factors` persiste `{eixo: {verdict, factors[], observations[]}}`.

---

## 3. Domínio Evidência (fotos)

### 3.1 Slots (C3)

Slots finais de `evidence_assets.slot` / `EvidenceSlot`:

```
FRONT_VIEW | LATERAL_VIEW | SERIAL_PLATE
```

`CONDITION_DETAIL` foi **substituído por `LATERAL_VIEW`** (já era usado na rubrica, no prompt e nos test cases). Slots ausentes/`FAILED` → inspeção permanece `PENDING_REVIEW` até re-upload.

### 3.2 `occurred_at` (C4)

`inspections.occurred_at timestamptz NOT NULL` = **timestamp local do device ao concluir o wizard** (offline-first). É **evidência capturada**, não julgamento:

- O guardião valida **plausibilidade**: não pode estar no futuro além de skew; coerência com GPS/submitted_at.
- **`seals.valid_until = occurred_at + 12m`** (D2) — não `submitted_at`/`completed_at`, não a emissão.
- A **janela do perfil** ordena por `occurred_at desc` (e o payload de entrada do perfil inclui `occurred_at` por vistoria).
- Refletido em: `schema-sql.md` (§4.3, §4.10), `perfil-equipamento.md`, `api-contract.md` (§9.1), `openapi.yaml` (`CreateInspectionRequest.occurredAt`, `Inspection.occurredAt`).

---

## 4. Domínio Catálogo de Checklist (C6)

Todo item de checklist é **DECLARADO** (operador) → pertence ao **Eixo B `OPERATIONAL_COMPLIANCE`** — nunca `PHYSICAL_CONDITION`/`CONTEXT` (que têm outras fontes: visão e ambiente).

Seed canônico `checklist_items_catalog` (criticalidade v1):

| item_code | axis | is_critical_failure |
|---|---|---|
| `MAINTENANCE_UP_TO_DATE` | `OPERATIONAL_COMPLIANCE` | **true** |
| `TRAINED_OPERATOR` | `OPERATIONAL_COMPLIANCE` | false |
| `PROPER_STORAGE` | `OPERATIONAL_COMPLIANCE` | false |
| `NO_VISIBLE_LEAK` | `OPERATIONAL_COMPLIANCE` | **true** (vazamento é crítico) |
| `PPE_PRESENT` | `OPERATIONAL_COMPLIANCE` | false |
| `CLEAR_AREA` | `OPERATIONAL_COMPLIANCE` | false |
| `SECURE_LASHING` | `OPERATIONAL_COMPLIANCE` | **true** |
| `DOCS_OK` | `OPERATIONAL_COMPLIANCE` | false |

> Criticalidade e pesos são **defaults configuráveis** em `motor_config` (não no DDL). Pesos são informativos — nunca compõem score (ADR-0001).

---

## 5. Domínio Selo

### 5.1 Elegibilidade (C12)

Elegibilidade do Selo é **propriedade do perfil**: `equipment_profiles.seal_eligible`. **NÃO existe** `seal_eligible` em `score_snapshots` (nem no `ScoreSnapshot` do OpenAPI). A antiga fórmula determinística (ex.: `riskScore ≤ 65`) está aposentada — quem decide é o Gemini no perfil.

### 5.2 Dossiê público LGPD (C13)

`DossierPublic` expõe **SOMENTE campos não quase-identificantes**:

- `equipment { make, model, fabrication_year, total_operating_hours }`
- `profile { asset_score, asset_classification, trend, seal { status, valid_until, reason } }`
- `inspections[] { date, operation_mode, classification, risk_score, seal_decision? }` — D3: por vistoria, só **indicadores operacionais** (classificação + `risk_score` do evento) para score-over-time; nunca comentário de revisor.
- `disclaimer`

**NÃO expõe:** `serial_number` (nem mascarado), cidade/região, GPS, nome de operador, fotos com identificação.

`seal.reason` no dossiê é **enum estruturado** (`SealReason`), nunca comentário livre do revisor:

```
ELIGIBLE | INSUFFICIENT_HISTORY | DIVERGENCE_RECURRENT | REJECTED_RECENT |
CRITICAL_FAILURE_RECENT | FRAUD_CONFIRMED | SEAL_REVOKED | PENDING_REVIEW
```

> **Aprovado (A5/D5, gate F1 §7.1):** base legal = legítimo interesse + consentimento do titular na emissão do Selo. A **matriz de estados HTTP** (ACTIVE/EXPIRED/SUPERSEDED/REVOKED/QR inativo/404/429/falha de backend) e o DTO exato vivem em `api-contract.md` §10.6 (D0). O `reason` público distingue estado do certificado de motivo de elegibilidade: `EXPIRED`/`SUPERSEDED` passam a ser valores próprios do `SealReason` em D2 — nunca `SEAL_REVOKED`.

---

## 6. Domínio API (REST DTOs)

- DTOs REST usam **camelCase** (convenção do `openapi.yaml`); os contratos JSON do Gemini (formato B vistoria/perfil) usam **snake_case**. Mapeamento é direto por campo (ex.: `asset_score` → `assetScore`).
- `EquipmentProfile` (API) espelha o contrato §2.1: `assetScore`, `assetClassification`, `trend`, `axisSummary`, `compliance`, `historyFlags`, `seal {eligible, reason, blockingFlags}`, `awaitingReview`, `recommendation`, `aiConfidence`, `needsHumanReview`, `window {includedCount, minAt, maxAt, pendingReviewCount}`, `currentSeal {status, validUntil}` (certificado vigente, distinto da recomendação), `generatedAt`.
- **`InspectionStatus`** inclui **`SUPERSEDED`** (C8) — estado terminal que o perfil inclui na janela:

```
DRAFT | SUBMITTED | PROCESSING | PENDING_REVIEW | APPROVED_SEAL | REJECTED |
RE_INSPECTION_REQUESTED | FAILED_UPLOAD | PROCESSING_FAILED | SUPERSEDED
```

- **`GeminiAnalysis`** (OpenAPI): `required` em **snake_case** (`ai_confidence`, `needs_human_review`, `divergence`, `evidence_flags`, `recommendation`) — corrigido (C9). Eixo `context` usa `ContextVerdict` (`NORMAL|ATENCAO|CRITICO`).
- **`INSPECTION_STATUS_META`** (C8, P0 analytics): mapa canônico `inspection_status → { label, tone }` em `server/src/types/contracts.ts` (espelho em `src/lib/api.ts`). A UI **formata** o status daqui e **nunca computa risco**. `tone ∈ {neutral, ok, warn, danger}`.
- **`CalendarEvent`** (P0 analytics, GET `/api/analytics/calendar`): período (`from`/`to`) → **eventos crus, 1 por vistoria com score_snapshot**. Base de data = **`occurredAt`** (C4); `valid_until` do Selo = `occurredAt + 12m` (C4/D2, não é a emissão). `riskScore` é o score de **VISTORIA** (evento); **`assetScore` do perfil NUNCA vive aqui** (C1). O frontend não agrega — agregados do período são backend (P1).

---

## 7. Decisões do dono — gate F1 (2026-08-18, aprovadas)

> Aprovadas pelo dono no gate da F1. Congeladas para o F2.

1. ✅ **A5/D5 — Dossiê público (LGPD):** adotado o **default seguro** (C13) — só campos não quase-identificantes (`make`, `model`, `fabrication_year`, `total_operating_hours`, `profile.asset_classification/trend`, `seal {status, valid_until, reason-enum}`). Base legal: **legítimo interesse + consentimento do titular na emissão do Selo**. Sem série, sem cidade/região, sem comentário de revisor.
2. ✅ **D1/D3 — Selo v1:** **todo selo exige decisão humana** do SOMPO_REVIEWER (auto-selo pós-v1 atrás de flag); override do revisor exige `override_reason`.
3. ✅ **N e janela do perfil:** `WINDOW_N=5` · `WINDOW_DAYS=365` · `MIN_FOR_TREND=2` · **`MIN_FOR_ELIGIBILITY=2`** (mínimo 2 vistorias para candidatar-se ao 1º Selo). Config-driven.
4. ⏸️ **P8 — Calibração futura:** dataset rotulado com outcome real (adiado, ver ADR-0001).
5. ⏸️ **Re-derivação do histórico (P7):** default é não re-superar; re-super completo fica decisão do dono (custo × auditoria).
6. ⏸️ **Válvula de escape de foto** do perfil via signed URL (gate de custo/privação do guardião a definir).
7. ⏸️ **Clima/telemetria na v1:** normalizados em `inspections.context_json` (tabelas `weather_snapshots`/`telemetry_snapshots` fora da v1).
8. ⏸️ **`scope_type='PORTFOLIO'`:** tratado como "toda a org" na v1 (sem entidade `portfolios`).

---

## 8. Limite de chamadas do Gemini live (dev/sandbox)

> **Regra de custo do motor (P0 analytics).** O Gemini é decision maker (ADR-0001); cada chamada REAL (`GEMINI_API_KEY` presente, `RealGeminiProvider`) consome cota/pagamento. Em dev **sem** chave o `MockGeminiProvider` (determinístico, custo zero) é o default (`server/src/motor/gemini.ts`).

- **Teto por execução (dev/sandbox):** **≤ 5 chamadas de vistoria por execução** de seed/demo/CLI (decisão do dono 2026-08-24; antes constava 10). Acima disso a execução **falha de propósito** com mensagem pedindo revisão do volume antes de rodar. Cada vistoria conta 1 chamada (estágio 1); o perfil (estágio 2) entra no somatório quando o snapshot fecha.
- **Estimativa antes de rodar:** qualquer script/CLI que dispare pipeline com Gemini live **imprime a estimativa de chamadas antes de executar** (ex.: "N vistorias + 1 perfil ≈ N+1 chamadas") e exige **confirmação explícita** (`--confirm`). Sem confirmação, aborta.
- **1 vistoria = 1 chamada (estágio 1) + 1 chamada de perfil (estágio 2)** quando o snapshot fecha — o teto por execução cobre o somatório.
- **`MOTOR_LIVE_MODE=1` é opt-in:** o provider REAL só é instanciado com a flag **e** `GEMINI_API_KEY`. Sem a flag, mesmo com chave setada, o default é o **mock determinístico** (custo zero, sem rede) — garante demo determinístico por engano.
- **Resultado live nunca vira golden test:** o `MockGeminiProvider` (golden set `rubric-test-cases.md`) é a fonte dos testes; resposta live é para inspeção/calibração, não para assert de CI.
- **Produção:** Vertex `southamerica-east1` (LGPD); o teto de custo fica no guardião/motor config da v1, fora do escopo do teto dev/sandbox.
- **Registro no contrato:** `server/src/motor/config.ts` (constantes do teto/estimativa/guard — `assertLiveRunAllowed`) em slice de implementação; este documento é a fonte da política.
