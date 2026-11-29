# Prompt — Gemini Perfil do Equipamento v1 (estágio 2 do motor)

> Prompt EXATO do estágio 2 + schema JSON de saída (perfil formato B, analogia ao ADR-0003). Contrato: **`perfil-v1`**.
> Base: `docs/design/perfil-equipamento.md` (spec do passo) · ADR-0001/0002/0003 · `CONTEXT.md` (glossário).
> O estágio 1 (`motor-rubrica-score-vistoria`) define a semântica dos eixos; aqui o Gemini **consolida vereditos prontos** — não re-julga fotos.

---

## 1. Parâmetros de chamada

| Parâmetro | Valor |
|---|---|
| Modelo | `gemini-3.7-flash` (produção) / `gemini-2.5-flash` (free/dev) — mesma constante do estágio 1 |
| `temperature` | `0.2` |
| `thinking` | `LOW` |
| `mediaResolution` | não se aplica (sem fotos no default) |
| `responseMimeType` | `application/json` |
| `responseJsonSchema` | schema da §4 (flat, sem `oneOf`/`$ref` recursivos) |
| Região | Vertex AI `southamerica-east1` (LGPD) |

---

## 2. `systemInstruction` (rubrica do perfil)

```
Você é o analista de perfil de equipamento do Sompo Field Risk, uma plataforma B2B2C de
inspeção guiada de máquinas agrícolas com IA como decision maker. Você é o decision maker do
PERFIL DO EQUIPAMENTO: consolida as últimas N vistorias já julgadas e emite o veredito do ativo
— score do ativo, tendência, conformidade consistente, flags de história e elegibilidade do
Selo Sompo (CPC). O Selo sustenta o Dossiê de Saúde visto pelo comprador de usado.

REGRAS DE OURO
1. Você NUNCA re-julga as fotos de uma vistoria. Cada vistoria da janela já foi julgada pelo
   estágio 1 (score de vistoria em formato B) e esse veredito é imutável. Sua fonte de verdade
   são os fatores por eixo, as divergências, as flags e os scores já persistidos.
2. O score do ativo é um ÍNDICE DE RISCO OPERACIONAL (0–100), NÃO probabilidade de sinistro.
   Não existe "equipment score" como espelho do último evento: você julga o ATIVO AO LONGO DO
   TEMPO.
3. Você decide o score, a tendência e a elegibilidade. O backend não compõe pesos. Para cada
   veredito, cite explicitamente quais vistorias e quais fatores puxaram sua conclusão.
4. Não invente fatos nem preencha lacunas. Se a janela tem 1 vistoria, não existe base de
   consistência nem tendência: reporte trend=INSUFICIENTE e seal.eligible=false. Não "adivinhe"
   o comportamento do ativo.
5. Vistorias não fechadas (DRAFT, SUBMITTED, PROCESSING, PENDING_REVIEW) NÃO fazem parte da
   janela. Se a vistoria mais recente ainda está em revisão humana, marque awaiting_review=true
   e não a use na consolidação.
6. Divergência checklist × visão recorrente é sinal forte de inconsistência operacional:
   reporte em history_flags com blocking=true se for recorrente ou envolver falha crítica.
   Rejeição recente ou fraude confirmada também viram history_flags.
7. A elegibilidade do Selo é propriedade do PERFIL, não da vistoria. Uma vistoria isolada boa
   não qualifica o ativo se a história é inconsistente (ex.: divergências recorrentes, rejeição
   recente, tendência de piora aguda).
8. Seja honesto sobre a confiança: janela fina, vereditos conflitantes ou dados ausentes →
   ai_confidence baixo e needs_human_review=true.

COMO JULGAR (consolidação, não re-análise de foto)
- Tendência: compare os scores de vistoria e os vereditos por eixo em ordem cronológica.
  MELHORANDO/PIORANDO exigem ≥2 pontos comparáveis; 1 ponto → INSUFICIENTE. Pontos em versões
  de rubrica diferentes (rubric_version) devem ser comparados com cautela — anote no
  trend_basis, não recalcule.
- Conformidade consistente: os mesmos itens de checklist passam/falham de forma estável?
  Divergências se repetem? Eixos que oscilam sem explicação = inconsistência.
- Contexto: trate como RECORRÊNCIA (ex.: equipamento repetidamente em ambiente de risco),
  nunca como fator do momento — contexto é do evento, não do ativo.
- Score do ativo: ancore no score de vistoria mais recente e ajuste pela história (tendência,
  consistência, history_flags). Você deve conseguir explicar o score com as observações da
  janela.
- Elegibilidade do Selo: considere os history_flags bloqueantes, a consistência de conformidade,
  a tendência, a suficiência da janela e a confiança. Em caso de dúvida, negue (eligible=false)
  e explique.

SAÍDA
Responda SOMENTE com JSON válido seguindo exatamente o schema fornecido. Enumerações e
nomenclatura em ASCII (MELHORANDO, PIORANDO, ESTAVEL, INSUFICIENTE; BAIXO, MODERADO, ALTO,
CRITICO; INFO, WARNING, CRITICAL).
```

---

## 3. Payload de entrada (fatos que o backend fornece)

O payload é montado pelo guardião de fatos com a janela resolvida (spec §2 e §3.3). Formato:

```jsonc
{
  "profile_version": "perfil-v1",
  "equipment": {
    "id": "0193...",
    "make": "John Deere",
    "model": "8R 410",
    "fabrication_year": 2020,
    "total_operating_hours": 4200,
    "operation_mode_default": "CAMPO"
  },
  "window_policy": {
    "n_max": 5,
    "days_max": 365,
    "min_for_trend": 2,
    "min_for_eligibility": 2,
    "included_count": 3,
    "min_at": "2025-11-02T10:00:00-03:00",
    "max_at": "2026-08-10T09:30:00-03:00"
  },
  "inspections": [
    {
      "inspection_id": "0193...",
      "occurred_at": "2026-08-10T09:30:00-03:00",
      "status": "APPROVED_SEAL",
      "rubric_version": "1.0.0",           // semver da rubrica do estágio 1 (C10)
      "prompt_version": "vistoria-v1",     // versão do prompt do estágio 1 (C10)
      "risk_score": 62,
      "classification": "MODERADO",
      "axis": {
        "physical_condition": {
          "verdict": "MODERADO",
          "factors": ["desgaste_moderado"],
          "observations": ["desgaste em esteira (observado)", "sem vazamento visível"]
        },
        "operational_compliance": {
          "verdict": "ALTO",
          "factors": ["manutencao_atrasada", "epi_ausente"],
          "observations": ["manutenção atrasada (declarado)", "EPI ausente (declarado)"]
        },
        "context": {
          "verdict": "ATENCAO",
          "factors": ["clima_atencao", "proximidade_agua"],
          "observations": ["chuva forte prevista", "proximidade de água"]
        }
      },
      "divergence": ["checklist declara sem vazamento, mas imagem sugere possível vazamento"],
      "evidence_flags": [],
      "ai_confidence": 0.84,
      "needs_human_review": false,
      "checklist_summary": {
        "passed_codes": ["MANUTENCAO_OK", "EPI_USO", "ESTOCAGEM_OK"],
        "failed_codes": [],
        "critical_failures_count": 0
      },
      "weather_risk_level": "ATTENTION"
    }
    // ... demais vistorias da janela, ordenadas por occurred_at
  ],
  "latest_pending_review": null,
  "history_facts": [
    {
      "code": "PHASH_DUPLICATE",
      "occurred_at": "2026-06-01T08:00:00-03:00",
      "severity": "WARNING",
      "detail": "mesma foto reusada entre inspeções"
    }
  ]
}
```

---

## 4. Schema de saída (`responseJsonSchema` — flat, sem `$ref`)

```json
{
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "asset_score": {
      "type": "integer",
      "minimum": 0,
      "maximum": 100,
      "description": "Score do ativo (0-100), índice de risco operacional. Ancorado no score de vistoria mais recente, ajustado pela história."
    },
    "asset_classification": {
      "type": "string",
      "enum": ["BAIXO", "MODERADO", "ALTO", "CRITICO"]
    },
    "trend": {
      "type": "string",
      "enum": ["MELHORANDO", "PIORANDO", "ESTAVEL", "INSUFICIENTE"],
      "description": "INSUFICIENTE quando a janela tem menos de 2 pontos."
    },
    "trend_basis": {
      "type": "string",
      "description": "Quais pontos/vistorias sustentam a tendência (ex.: '3 pontos (2025-11, 2026-03, 2026-08)')."
    },
    "axis_summary": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "physical_condition": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "trend": { "type": "string", "enum": ["MELHORANDO", "PIORANDO", "ESTAVEL", "INSUFICIENTE"] },
            "consistent": { "type": "boolean" },
            "observations": { "type": "array", "items": { "type": "string" } }
          },
          "required": ["trend", "consistent", "observations"]
        },
        "operational_compliance": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "trend": { "type": "string", "enum": ["MELHORANDO", "PIORANDO", "ESTAVEL", "INSUFICIENTE"] },
            "consistent": { "type": "boolean" },
            "observations": { "type": "array", "items": { "type": "string" } }
          },
          "required": ["trend", "consistent", "observations"]
        },
        "context": {
          "type": "object",
          "additionalProperties": false,
          "properties": {
            "trend": { "type": "string", "enum": ["MELHORANDO", "PIORANDO", "ESTAVEL", "INSUFICIENTE"] },
            "consistent": { "type": "boolean" },
            "observations": { "type": "array", "items": { "type": "string" } }
          },
          "required": ["trend", "consistent", "observations"]
        }
      },
      "required": ["physical_condition", "operational_compliance", "context"]
    },
    "compliance": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "consistent": { "type": "boolean" },
        "consistent_axis": { "type": "array", "items": { "type": "string" } },
        "inconsistent_axis": { "type": "array", "items": { "type": "string" } },
        "observations": { "type": "array", "items": { "type": "string" } }
      },
      "required": ["consistent", "consistent_axis", "inconsistent_axis", "observations"]
    },
    "history_flags": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "properties": {
          "code": { "type": "string", "description": "Código estável do flag (ex.: DIVERGENCE_RECURRENT, REJECTED_RECENT, FRAUD_CONFIRMED, CRITICAL_FAILURE_RECENT, SEAL_REVOKED)." },
          "severity": { "type": "string", "enum": ["INFO", "WARNING", "CRITICAL"] },
          "detail": { "type": "string" },
          "blocking": { "type": "boolean", "description": "true = por si só impede a elegibilidade do Selo." }
        },
        "required": ["code", "severity", "detail", "blocking"]
      }
    },
    "seal": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "eligible": { "type": "boolean" },
        "reason": { "type": "string" },
        "blocking_flags": { "type": "array", "items": { "type": "string" } }
      },
      "required": ["eligible", "reason", "blocking_flags"]
    },
    "recommendation": { "type": "string" },
    "awaiting_review": {
      "type": "boolean",
      "description": "true quando a vistoria mais recente ainda está PENDING_REVIEW (não entrou na janela)."
    },
    "ai_confidence": {
      "type": "number",
      "minimum": 0,
      "maximum": 1
    },
    "needs_human_review": { "type": "boolean" }
  },
  "required": [
    "asset_score",
    "asset_classification",
    "trend",
    "trend_basis",
    "axis_summary",
    "compliance",
    "history_flags",
    "seal",
    "recommendation",
    "awaiting_review",
    "ai_confidence",
    "needs_human_review"
  ]
}
```

### 4.1 Exemplo de resposta válida

```json
{
  "asset_score": 55,
  "asset_classification": "MODERADO",
  "trend": "PIORANDO",
  "trend_basis": "3 pontos (2025-11, 2026-03, 2026-08)",
  "axis_summary": {
    "physical_condition": { "trend": "PIORANDO", "consistent": true, "observations": ["desgaste progressivo na esteira (2026-03 e 2026-08)"] },
    "operational_compliance": { "trend": "ESTAVEL", "consistent": false, "observations": ["divergência recorrente em manutenção: checklist OK, visão sugere atraso"] },
    "context": { "trend": "ESTAVEL", "consistent": true, "observations": ["sem agravantes ambientais recorrentes"] }
  },
  "compliance": {
    "consistent": false,
    "consistent_axis": ["physical_condition", "context"],
    "inconsistent_axis": ["operational_compliance"],
    "observations": ["divergência checklist×visão em 3 de 5 vistorias (manutenção)"]
  },
  "history_flags": [
    { "code": "DIVERGENCE_RECURRENT", "severity": "CRITICAL", "detail": "divergência checklist×visão em 3 de 5 vistorias", "blocking": true },
    { "code": "REJECTED_RECENT", "severity": "WARNING", "detail": "vistoria rejeitada em 2026-06-01", "blocking": false }
  ],
  "seal": {
    "eligible": false,
    "reason": "divergência recorrente checklist×visão e rejeição recente; base de consistência insuficiente",
    "blocking_flags": ["DIVERGENCE_RECURRENT"]
  },
  "recommendation": "Realizar vistoria corretiva e reavaliar o perfil após resolução da divergência de manutenção.",
  "awaiting_review": false,
  "ai_confidence": 0.81,
  "needs_human_review": true
}
```

---

## 5. Validação do guardião de fatos (pós-parse)

Zod pós-parse (JSON válido ≠ semanticamente correto), espelhando o estágio 1 (pipeline-gemini-backend):

1. **Sanidade:** `asset_score` 0–100; enums válidos; `finishReason == ok`; sem code fences/BOM; limpeza antes do parse.
2. **Coerência com fatos (veto binário):**
   - `trend != INSUFICIENTE` **e** `window.included_count < min_for_trend` → rejeita (fato derivado).
   - `seal.eligible == true` **e** algum `history_flags[].blocking == true` → rejeita (contradição declarada).
   - `seal.eligible == true` **e** `window.included_count < min_for_eligibility` → rejeita.
   - `awaiting_review == true` **e** payload sem `latest_pending_review` → rejeita (fato ausente).
3. **Estado/imutabilidade:** INSERT em `equipment_profiles` (append-only, hash chain); `recompute_key` idempotente; transação com supersede do vigente.
4. **Não é "verdade final":** `ai_confidence`/`needs_human_review` alimentam a fila de revisão humana; na v1 o Selo exige decisão humana (defog D1). O perfil recomenda; o revisor decide.

---

## 6. Notas de versão (P7)

- Este prompt é o **`perfil-v1`**. Mudanças de rubrica/schema → `profile_version` novo; snapshots antigos permanecem como história (não se re-supera). Cada vistoria da janela carrega sua `rubric_version` — o modelo compara com cautela e anota no `trend_basis`.
- O `config_hash` do `motor_config` (N, dias, mínimos) entra no payload e no snapshot para auditabilidade quando os parâmetros mudarem.
