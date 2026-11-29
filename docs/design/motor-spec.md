# Spec — Motor do Sompo Field Risk (2 níveis, Gemini decision maker)

> Documento vivo do grill 2026-08-18. O motor é o coração do produto — se o backend ficar certo, ganhamos. Esta spec consolida o que está **decidido** e marca em **aberto** o que ainda está no grill.
> Base: ADR-0001 (Gemini decision maker) · ADR-0002 (score 2 níveis) · ADR-0003 (formato B).

## 1. Decidido

### 1.1 Semântica do score

- O score é um **índice de risco operacional** (0–100), **não probabilidade de sinistro**.
- Existe em **dois níveis**: **score de vistoria** (evento) e **perfil do equipamento** (ativo).
- `riskScore`/`latestRiskScore` do protótipo (score único + espelho) estão aposentados.

### 1.2 Score de vistoria — formato B (estruturado)

O Gemini julga **cada vistoria** e responde JSON estruturado:

```jsonc
{
  "riskScore": 62,                // 0–100, decidido pelo modelo
  "classification": "MODERADO",   // BAIXO | MODERADO | ALTO | CRITICO
  "axis": {
    "physical_condition":   { "verdict": "MODERADO", "observations": ["desgaste em esteira", "sem vazamento visível"] },
    "operational_compliance":{"verdict": "ALTO",     "observations": ["manutenção atrasada (declarado)", "EPI ausente (declarado)"] },
    "context":              { "verdict": "ATENCAO",  "observations": ["chuva forte prevista", "proximidade de água"] }
  },
  "divergence": ["checklist declara sem vazamento, mas imagem sugere possível vazamento"],
  "evidence_flags": [],
  "ai_confidence": 0.84,
  "needs_human_review": false,
  "recommendation": "Manutenção preventiva recomendada antes do próximo ciclo."
}
```

- **Inputs da vistoria:** 3 fotos (frontal, lateral, close-up serial) + checklist binário + modo (Campo/Transporte) + GPS declarado + clima (Open-Meteo) + telemetria (se houver) + identidade do equipamento (marca/modelo/ano/horas).
- O modelo **decide o score**; o backend não compõe pesos (nada de `calculateInspectionScores`).

### 1.3 Perfil do equipamento — o passo que o protótipo não tinha

- O Gemini consolida as **últimas N vistorias** (scores, fatores, evidências, checklist, história) e emite o veredito do **ativo**.
- Sustenta o **Selo Sompo** e o score-over-time do Dossiê.
- Formato de saída do perfil: **DECIDIDO** (P4 — `perfil-equipamento.md` §4; contrato canônico em `contracts-canonicos.md`).

### 1.4 Backend = guardião de fatos

- Veta por **fato binário** (sempre): anti-fraude (phash duplicado, GPS divergente, serial não autêntico), sanidade (score fora de 0–100, JSON inválido, finishReason != ok), estado (idempotência, imutabilidade, máquina de estados, hash chain).
- Guarda o **conflito**: divergência checklist × evidência visual → **revisão humana obrigatória**, nunca decisão silenciosa.
- Fronteira exata do veto × julgamento: **DECIDIDO** (P2 — `rubric-vistoria.md` §5; gate de revisão C7).

## 2. Fluxo de análise (workflow do motor)

```
VISTORIA ──(fotos + checklist + contexto)──▶ GEMINI vistoria ──▶ structured output (formato B)
    │                                                              │
    │                                                              ▼
    │                                                     guardião de fatos
    │                                                   (veto anti-fraude/sanidade)
    │                                                              │
    │                                                              ▼
    │                                                   snapshot imutável da vistoria
    │                                                              │
    └────────────── últimas N vistorias ───────────────────────────▶ GEMINI perfil ──▶ veredito do ativo
                                                                        │
                                                                        ▼
                                                              elegibilidade do SELO → QR/Dossiê
```

## 3. Em aberto (grill continua)

| # | Pergunta | Estado |
|---|---|---|
| P1 | **Rubrica/prompt do score de vistoria**: como cada eixo é definido em linguagem de domínio? O que conta como "desgaste", "vazamento", "conformidade"? | **DECIDIDO** — `rubric-vistoria.md` + `prompts/gemini-vistoria-v1.md` + `contracts-canonicos.md` |
| P2 | **Fronteira fato duro × julgamento** (ADR-0001): cenário "checklist marca falha crítica, Gemini não vê dano" — quem vence? Backend bloqueia ou Gemini decide + flag? | **DECIDIDO** — `rubric-vistoria.md` §5 (divergência → revisão humana; score preservado) |
| P3 | **Determinismo/reprodutibilidade**: temperature, seed, re-execução do score para auditoria? O snapshot guarda prompt+response? | **DECIDIDO** — `rubric-vistoria.md` §7 + `schema-sql.md` §4.6/§4.7 (campos de auditoria C5) |
| P4 | **Perfil do equipamento — formato e janela**: quantas vistorias (N)? intervalo de tempo? O perfil re-analisa as vistorias cruas ou lê os fatores já estruturados? Output: score + tendência + elegibilidade? | **DECIDIDO** — `perfil-equipamento.md` + `prompts/gemini-perfil-v1.md` + `contracts-canonicos.md` |
| P5 | **Quando o perfil é re-computado?** a cada nova vistoria? job agendado? sob demanda? | **DECIDIDO** — `perfil-equipamento.md` §5 (evento + sob demanda + job diário; idempotente) |
| P6 | **Confiança do modelo**: threshold de `ai_confidence` para revisão humana obrigatória? | **DECIDIDO** — `rubric-vistoria.md` §6 (threshold **0,60**, C7) |
| P7 | **Evolução da rubrica**: versionamento do prompt/schema; como validar mudanças sem re-super de todo o histórico? | **DECIDIDO** — `rubric-vistoria.md` §8 + `contracts-canonicos.md` (versões C10) |
| P8 | **Calibração futura**: quando entra dataset rotulado com outcome real; o que acontece com o score da rubrica quando calibramos? | adiado (ver ADR-0001) |

## 4. Contradições a corrigir nas docs

- `motor-regras-spec.md` (fórmula determinística `calculateInspectionScores`) → superseded pelo pivô; vira diretriz de rubrica, não fórmula fixa.
- `pipeline-gemini-backend.md` ("LLM só extrai evidências, nunca decide") → atualizado: Gemini decide o score (formato B) e consolida o perfil.
- `field-risk-flow.html` (princípio "A IA não é dona do score") → contradiz ADR-0001; a guarda agora é do backend (fatos), não do score.

## 5. Modo live dev/sandbox — limites e gate de custo (P0.6)

O Gemini é decision maker (ADR-0001); cada chamada REAL consome cota/pagamento. O modo live dev/sandbox é **opt-in** e controlado por custo:

- **Habilitação:** provider REAL só instancia com `GEMINI_API_KEY` **e** `MOTOR_LIVE_MODE=1` (`createGeminiProvider` / `isLiveModeEnabled`). Sem a flag, mesmo com chave setada, o default é o **`MockGeminiProvider`** determinístico (custo zero, sem rede) — demo determinístico garantido.
- **Teto por execução:** **≤ 5 vistorias** (`LIVE_MODE_CAP_INSPECTIONS`). Cada vistoria = 1 chamada (estágio 1) + 1 perfil (estágio 2) quando o snapshot fecha; o somatório entra no teto.
- **Estimativa + confirmação:** `estimateLiveCalls` imprime a estimativa antes de rodar; `assertLiveRunAllowed` exige `--confirm`, key e flag, e aborta de propósito fora das regras (erro `LiveRunForbiddenError`).
- **Golden test proibido:** resposta live **nunca** vira golden test de CI (`LIVE_MODE_GOLDEN_TEST_FORBIDDEN`); o `MockGeminiProvider` é a fonte dos testes.
- **Fonte da política:** `contracts-canonicos.md` §8 (este documento é o resumo de fronteira; o contrato é a fonte).
