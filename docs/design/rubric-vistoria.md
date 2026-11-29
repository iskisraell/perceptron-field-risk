# Rubrica — Score de Vistoria (Estágio 1 do Motor)

> Documento vivo. Fecha o **estágio 1 do motor** (ADR-0001..0003): como o Gemini julga **cada vistoria** e emite o **score de vistoria** em **formato B**.
> Base: ADR-0001 (Gemini decision maker) · ADR-0002 (score 2 níveis) · ADR-0003 (formato B) · `motor-spec.md` §1.2 e §3 (P1–P3, P6–P7).
> Referência herdada: `docs/wayfinder/tickets/motor-regras-spec.md` — define **o que conta como falha crítica** (diretriz de rubrica, **não fórmula fixa**).
> Prompt exato e schema JSON: `docs/design/prompts/gemini-vistoria-v1.md` · Casos seed→expected: `docs/design/rubric-test-cases.md`.
> Glossário: ver `CONTEXT.md` (raiz do repo). Terminologia: **score de vistoria** (evento) ≠ **perfil do equipamento** (ativo).

---

## 1. Propósito e fronteira de responsabilidade

O Gemini é o **decision maker** do score de vistoria (ADR-0001). Esta rubrica define, em **linguagem de domínio**, o que o modelo deve julgar em cada eixo e como as entradas da vistoria viram **veredito por eixo** e, por fim, o **`riskScore` 0–100** + classificação. O backend **não compõe pesos nem decide score** — é o **guardião de fatos**: veta por fato binário (anti-fraude, sanidade, estado) e guarda o **conflito** (divergência checklist × evidência visual → revisão humana, nunca decisão silenciosa).

Fronteira em uma frase: **o Gemini decide o julgamento; o backend decide os fatos e o destino do conflito.**

### 1.1 O que esta rubrica não é

- **Não é fórmula determinística.** O antigo `calculateInspectionScores` (pesos +25/+20/...) morreu (ADR-0001). Os pesos históricos sobrevivem apenas como **intuição de severidade relativa** para calibrar a linguagem da rubrica.
- **Não decide o perfil do equipamento.** O perfil é o estágio 2 (ver `perfil-equipamento-gemini`); a vistoria é o insumo.
- **Não substitui o veto de sanidade.** O backend continua rejeitando JSON inválido, `riskScore` fora de 0–100, `finishReason != ok`, etc.

---

## 2. Entradas da vistoria

| # | Entrada | Tipo | Fonte | Obrigatória |
|---|---|---|---|---|
| 1 | Fotos (frontal, lateral, close-up serial) | 3 imagens (JPEG/WebP/PNG/HEIC) | Device (strip-all EXIF/GPS) → S3 | Sim |
| 2 | Checklist binário | itens `{item_code, label_pt, passed}` | Wizard P2 | Sim |
| 3 | Modo de operação | `CAMPO \| TRANSPORTE` | Wizard P1 | Sim |
| 4 | GPS declarado | `{lat, lng, accuracy_m}` | Wizard P1 (auto + fallback manual) | Sim |
| 5 | Clima | Open-Meteo + Flood API (`temp_c, humidity_pct, wind_speed_kmh, precipitation_mm, conditions, weather_risk_level, flood_risk`) | API (assíncrona; sem rede → `ATTENTION` default) | Sim (default `ATTENTION` quando ausente) |
| 6 | Telemetria | `{engine_hours, engine_temp_c, hydraulic_pressure_bar, fuel_level_pct, vibration_mm_s, anomaly_level}` | OEM (se houver) | Não |
| 7 | Identidade do equipamento | `{make, model, fabrication_year, total_operating_hours, serial_number}` | Catálogo | Sim |

**Contrato técnico das fotos:** o prompt referencia cada foto por slot (`FRONT_VIEW`, `LATERAL_VIEW`, `SERIAL_PLATE`). O backend garante que as 3 fotos existem e passaram no dedupe (phash) **antes** de chamar o Gemini (fato binário). Slot ausente ou `FAILED` → inspeção permanece `PENDING_REVIEW` até re-upload (decisão do dono D17).

> **Nota de nomenclatura:** o slot 2 é **`LATERAL_VIEW`** (canônico, C3 — `contracts-canonicos.md`). `CONDITION_DETAIL` foi substituído em `evidence_assets.slot`, na API e no OpenAPI. Slots finais: `FRONT_VIEW | LATERAL_VIEW | SERIAL_PLATE`.

---

## 3. Eixos — definição em linguagem de domínio

O score de vistoria julga **três eixos** (CONTEXT.md): **condição física** (o que a visão vê), **conformidade operacional** (checklist + histórico) e **contexto** (clima, geo, telemetria, modo). Cada eixo recebe um **veredito** e uma lista de **fatores** (códigos estáveis, ver §8) + **observações** em linguagem natural.

### 3.1 Eixo A — `physical_condition` (condição física)

Fonte: **visão (as 3 fotos)**. Julga o que está visível no equipamento. O modelo **só afirma o que vê**; ausência de evidência não é "está bom" — é "não verificado" e vira flag de confiança (ver §6).

Definições de domínio (o que conta):

| Fenômeno | O que conta como presente | Gravidade crescente |
|---|---|---|
| **Desgaste** | Esteiras/trilhos com sulcos profundos ou elos desgastados; pneus carecas (tread ≤ limite), com cortes/bolhas; correias/lonas trincadas ou desfiadas; perda de material em áreas de atrito. | leve → moderado → severo (compromete operação) |
| **Vazamento** | Mancha oleosa no solo sob o equipamento; respingos ou película oleosa em componentes (motor, bomba hidráulica, cilindros); gotejamento ativo; trilha de vazamento entre fonte e solo. | vestígio → ativo (gotejando) → crítico (reservatório baixo/área grande) |
| **Corrosão** | Ferrugem superficial (manchas, oxidação em parafusos/soldas) vs **corrosão estrutural** (perda de seção, escamação, comprometimento de chassi/estrutura). | superficial → estrutural |
| **Dano estrutural** | Trinca visível (pintura/estrutura), empenamento, solda rompida, guardas/para-lamas danificados, elemento de fixação ausente. | cosmético → funcional → crítico |
| **Dano em componente crítico** | Braço/implemento quebrado, cilindro com vazamento, engate comprometido, componente de segurança danificado (proteção de PTO, cabine). | qualquer ocorrência relevante |
| **Estado geral / limpeza** | Acúmulo de terra/restos vegetais que escondem componentes (obstrui inspeção) — **não é falha em si**, vira flag de evidência. | n/a |

**Veredito por eixo:** o modelo mapeia os fenômenos observados (com gravidade e contagem) para `BAIXO | MODERADO | ALTO | CRITICO`. Regra de bom senso na rubrica: **1 ocorrência de dano crítico** (vazamento ativo, corrosão estrutural, dano estrutural em área de segurança) → eixo **não pode ser BAIXO**; **2+ ocorrências críticas ou 1 crítica + 1 moderada** → eixo **ALTO ou CRITICO**. (Referência de severidade herdada: vazamento +25, condição física era o peso mais alto do motor antigo.)

### 3.2 Eixo B — `operational_compliance` (conformidade operacional)

Fonte: **checklist binário** + **histórico de manutenção** (quando disponível). Julga o que foi **declarado** e o que o histórico confirma.

Definições de domínio:

| Item de conformidade | O que conta como não conforme |
|---|---|
| **Manutenção** | Checklist `manutenção preventiva em dia` = FALHA; ou histórico com `maintenance_records` sem registro preventivo recente e `next_due_at` vencido. |
| **Operador** | Checklist `operador treinado/capacitado` = FALHA. |
| **EPI** | Checklist `EPI disponível/uso` = FALHA. |
| **Estocagem** | Checklist `estocagem adequada (cobertura/local)` = FALHA. |
| **Transporte/amarras** | Em modo `TRANSPORTE`: checklist `amarras/retenção` = FALHA. Em `CAMPO`: item não se aplica (não é falha). |
| **Documentação** | Checklist `documentação/registros atualizados` = FALHA. |

**Itens críticos (`is_critical_failure=true` no catálogo):** uma falha declarada em item crítico (ex.: vazamento, manutenção atrasada, amarras no transporte) **sempre dispara revisão humana** — é fato binário do domínio (ver §5). O catálogo atual (herdado) trata como críticos os itens de vazamento, manutenção e amarras/transporte; a lista exata vive em `checklist_items_catalog`.

**Declarado × observado:** observações devem distinguir a fonte: `"manutenção atrasada (declarado)"` vs `"vazamento visível (observado)"` — alinhado ao exemplo do `motor-spec.md` §1.2. A distinção é o insumo para detectar **divergência** (§5).

**Veredito por eixo:** o modelo pondera **quantos itens falharam, quais são críticos** e se há histórico contraditório. Referência herdada de severidade relativa (não é fórmula): falha crítica ≈ peso alto; 3+ falhas não-críticas ≈ peso médio-alto.

### 3.3 Eixo C — `context` (contexto)

Fonte: **modo + GPS + clima + telemetria**. Julga fatores ambientais/operacionais do momento. Veredito do eixo: `NORMAL | ATENCAO | CRITICO` (sem acento no JSON; rótulo acentuado na UI).

| Fator | O que conta como `ATENCAO` | O que conta como `CRITICO` |
|---|---|---|
| **Clima (Open-Meteo)** | `weather_risk_level=ATTENTION` (ex.: chuva moderada, vento forte, calor extremo) — converte para `ATENCAO` | `weather_risk_level=CRITICAL` (ex.: tempestade, chuva torrencial, geada, vento severo) |
| **Proximidade de água / inundação** | Risco de inundação **próximo** (Flood API) ou equipamento em área alagável | Inundação **iminente/ativa** na localização |
| **Modo de operação** | — | `TRANSPORTE` em vistoria de equipamento em deslocamento (risco de acidente de trânsito) — ver nota |
| **Telemetria** | `anomaly_level=WARNING` (ex.: temp motor elevada, vibração alta) | `anomaly_level=CRITICAL` (ex.: pressão hidráulica fora da faixa, temp crítica) |
| **Dados indisponíveis** | Sem dados de clima → **`ATTENTION` default** (nunca `NORMAL` "por otimismo") | — |

> **Nota modo:** `TRANSPORTE` **não** é falha automática — é fator de contexto. O julgamento de transporte inseguro vive no checklist (amarras). O modo eleva a atenção do eixo quando combinado com outra condição de risco (chuva + transporte em estrada).

**Veredito por eixo:** `NORMAL` se nenhum fator de atenção; `ATENCAO` se 1+ fator de atenção e nenhum crítico; `CRITICO` se 1+ fator crítico. O eixo de contexto **nunca puxa o score para baixo** (é somente agravante), e **não** entra como "bônus" de risco baixo.

---

## 4. Das entradas ao veredito por eixo (fluxo de decisão do modelo)

```
ENTRADAS ──▶ POR EIXO ──▶ SCORE ──▶ CLASSIFICAÇÃO
                                  │
                                  ▼
              divergências + flags + confiança + review + recomendação (formato B)

Eixo A (condição física): 3 fotos ──▶ fenômenos observados (gravidade) ──▶ veredito BAIXO|MODERADO|ALTO|CRITICO
Eixo B (conformidade):    checklist + histórico ──▶ falhas (críticas/não) ──▶ veredito BAIXO|MODERADO|ALTO|CRITICO
Eixo C (contexto):        modo + GPS + clima + telemetria ──▶ fatores ──▶ veredito NORMAL|ATENCAO|CRITICO
```

1. **Por eixo (separado):** o modelo avalia cada eixo com sua fonte, emite veredito + fatores + observações. As observações declaram a **fonte** (declarado/observado) e a **incerteza** (ex.: "não é possível confirmar vazamento pela foto — obstruído").
2. **Score global (`riskScore` 0–100):** o modelo **integra os três eixos** e decide um único número. Diretriz de integração (linguagem de domínio, não pesos fixos):
   - Eixo A e B são os **motores principais** (condição e conformidade dominam o risco operacional).
   - Eixo C é **agravante**: `ATENCAO` adiciona pressão moderada; `CRITICO` adiciona pressão alta; `NORMAL` não reduz.
   - **Invariantes de sanidade semântica** (o modelo deve respeitar; o backend valida o que é binário):
     - qualquer eixo A ou B com veredito `CRITICO` ⇒ `riskScore` ≥ 70;
     - eixo C `CRITICO` ⇒ `riskScore` ≥ 50;
     - nenhum eixo pior que `MODERADO` ⇒ `riskScore` < 70 (não pode haver score alto sem nenhum eixo alto).
   - Estas invariantes são **contrato de sanidade** do formato B (o backend pode vetar por fato binário se violadas — ver §7).
3. **Classificação (`classification`):** mapeia `riskScore` nas faixas da §4.1 (o modelo emite ambos; a classificação é função declarada do score).

### 4.1 Faixas de classificação — `riskScore` → classe

| `riskScore` | Classificação | Leitura de domínio |
|---|---|---|
| 0 – 49 | `BAIXO` | Equipamento em condição aceitável; sem indício relevante de risco operacional imediato |
| 50 – 69 | `MODERADO` | Há fatores de atenção; recomenda acompanhamento/manutenção preventiva |
| 70 – 84 | `ALTO` | Condição ou conformidade comprometida; exige ação corretiva e **revisão humana** |
| 85 – 100 | `CRITICO` | Risco operacional severo; **revisão humana obrigatória** e re-inspeção recomendada |

Quebras em **49/69/84** (alinhadas à proposta baseline do `motor-regras-spec` e ao defog). **Fronteira exata a confirmar pelo dono** (openQuestions): o ticket baseline coloca 49 em `BAIXO` (30–49); o defog coloca 49 em `MODERADO` (`<49`). Esta rubrica adota **49 ∈ BAIXO** para não ter "gap" e manter o arredondamento natural, mas o valor é configurável (`motor_config`).

> **Faixas são diretriz, não fórmula:** o modelo decide o `riskScore`; a classificação é derivada das faixas. O backend valida apenas a consistência score↔classificação (fato binário).

---

## 5. Divergência checklist × visão e a fronteira P2

A **divergência** é a diferença entre o que o **checklist declarou** e o que a **visão observou**. É o coração do "guardião de conflitos" (ADR-0001): conflito declarado → **revisão humana obrigatória**, nunca decisão silenciosa.

### 5.1 Como o modelo declara divergência

O Gemini preenche `divergence[]` (lista de strings) sempre que houver **qualquer** das situações:

| Cenário | Exemplo de divergência declarada |
|---|---|
| Checklist diz OK, visão vê anormalidade | `"checklist declara sem vazamento, mas a imagem frontal sugere possível vazamento de óleo no solo"` |
| Checklist declara falha, visão não vê | `"checklist declara vazamento crítico, mas nenhuma das 3 fotos mostra mancha, gotejamento ou película oleosa"` |
| Visão inconclusiva para item declarado | `"foto lateral com obstrução de terra; não é possível confirmar/refutar o estado de correias declarado como OK"` |

Regras para o modelo:
- **Nunca silenciar** uma discordância. Se não der para afirmar, declare a incerteza (isso é divergência por inconclusão, não por discordância — mas também vira review).
- Distinguir **divergência por discordância** (visão contradiz declaração) de **divergência por inconclusão** (visão não consegue verificar). Ambas vão para `divergence[]`; o backend trata as duas como gatilho.

### 5.2 Fronteira P2 — quem vence? (recomendação concreta)

**Cenário: checklist declara falha crítica (ex.: vazamento), Gemini não vê dano nas fotos.**

Recomendação: **ninguém decide sozinho — a divergência vira revisão humana, e o score do Gemini é preservado e auditado.**

Concretamente, por camada:

1. **Backend (fato binário):** se o checklist declarou falha em item **crítico** (`is_critical_failure=true` no catálogo), o backend **força `needs_human_review=true`** (→ `PENDING_REVIEW`) **independente** do que o Gemini viu ou do `riskScore` emitido. Falha crítica declarada é um fato do domínio (declaração do operador com implicação de segurança/selo); o julgamento visual **não pode desfazê-la silenciosamente**.
2. **Gemini (julgamento):** o modelo **não é bloqueado** — ele decide o `riskScore` normalmente (a falha declarada conta no eixo de conformidade) e **declara a divergência** em `divergence[]` (visão não corrobora). Se a visão *sugerir* o contrário do checklist, também o diz.
3. **Destino:** inspeção vai a `PENDING_REVIEW`. O revisor olha a evidência (3 fotos + sidecar) e decide (Aprovar Selo / Re-inspeção / Recusar), com `reviewer_decisions` vinculado à identidade.
4. **Score preservado:** o `riskScore` do Gemini **nunca é descartado** — entra no snapshot imutável como o julgamento do evento. O que a revisão humana decide é o **veredito final do selo**, não o score do evento.

**Fronteira simétrica:** quando o checklist diz OK e a **visão vê** dano (o caso "checklist limpo, foto mostra vazamento"), vale o mesmo: divergência declarada → `needs_human_review=true` (forçado pelo backend quando `divergence[]` não-vazio, e pelo próprio modelo quando reconhece o conflito). O backend trata `divergence[]` **não-vazio** como gatilho binário de `PENDING_REVIEW`.

> **Resumo da fronteira:** (a) falha crítica **declarada** no checklist → backend força review por fato binário; (b) qualquer divergência **declarada** pelo Gemini (`divergence[]`) → backend força review por fato binário; (c) o score do Gemini é sempre preservado no snapshot. Em nenhum cenário o conflito é resolvido em silêncio.

---

## 6. `ai_confidence`, `needs_human_review` e qualidade de evidência (P6)

### 6.1 `ai_confidence` (0–1)

Confiança **auto-avaliada** do modelo no julgamento (calibrada por incerteza de imagem, obstrução, qualidade de foto, ambiguidade). **Nunca** entra no cálculo do `riskScore` — alimenta apenas o roteamento de revisão (princípio do defog: `ai_confidence` alimenta `needs_human_review`, nunca o score).

O modelo deve **rebaixar** a confiança quando:
- 1+ foto `poor` ou com obstrução relevante (não dá para ver o componente);
- serial ilegível ou não visível;
- clima/telemetria indisponíveis (contexto parcial);
- divergência checklist × visão presente (conflito real).

### 6.2 Threshold de revisão (P6)

Recomendação: **`ai_confidence < 0.60` ⇒ `needs_human_review=true`** (o backend força como fato binário, mesmo que o modelo diga `false`).

| Condição | `needs_human_review` | Quem decide |
|---|---|---|
| `ai_confidence < 0.60` | **true (forçado)** | Backend (fato binário) |
| Falha crítica declarada no checklist | **true (forçado)** | Backend (fato binário) |
| `divergence[]` não-vazio | **true (forçado)** | Backend (fato binário) |
| `riskScore` ≥ 70 (classificação ALTO/CRITICO) | **true (forçado)** | Backend (fato binário, alinhado ao gate `riskScore ≥ 70` do defog) |
| Foto obrigatória `poor`/`FAILED` ou serial ilegível | **true (recomendado pelo modelo; forçado pelo backend se flag de qualidade ausente)** | Modelo declara; backend garante |
| Nenhum gatilho acima | `false` (v1: mesmo assim **todo selo passa por humano** — D1; o `needs_human_review` decide a **prioridade**, não se há selo) | Modelo |

> **Nota v1 (D1):** mesmo com `needs_human_review=false`, a emissão de **Selo** na v1 exige decisão humana (não há auto-selo). O `needs_human_review` controla **quem entra na fila prioritária de review**, e o backend **força** os gatilhos binários acima.

O threshold `0.60` é **conservador** e deve ser calibrado com dados reais nas primeiras semanas (openQuestions: confirmar 0.60 vs 0.50).

---

## 7. Determinismo, reprodutibilidade e guardião de sanidade (P3)

### 7.1 Parâmetros de geração (recomendação)

| Parâmetro | Valor | Justificativa |
|---|---|---|
| `temperature` | **0.0** | Máximo determinismo para auditoria/re-execução |
| `topP` | **1.0** | Sem truncamento de cauda |
| `seed` | **fixo (0)** | Geminação de amostragem; suporte depende do modelo (ver risco) |
| `responseMimeType` | `application/json` | Structured output (ver prompt v1) |
| `responseSchema` | schema format B (v1) | Schema do contrato (ADR-0003) |

### 7.2 Re-execução para auditoria

O `DATA_ADMIN_DEMO` pode **re-processar** uma inspeção (`POST /api/admin/.../reprocess`) com os **mesmos bytes** de entrada. Para a re-execução ser auditável e comparável:

- O **snapshot** (imutável) guarda, por inspeção: `rubric_version` (semver), `prompt_version`, `schema_version`, `model_version`, `generation_config` (temperature/topP/seed), `prompt_hash` (SHA-256 do prompt resolvido), `photo_hashes` (SHA-256 de cada foto), `config_hash` (hash do `motor_config`), `raw_response` (JSON bruto do Gemini), `finish_reason`, `riskScore`, `ai_confidence` (C5).
- A re-execução só é **comparável** (delta de score) quando usa a **mesma versão** de rubrica/prompt/schema/modelo. Versões diferentes → comparação inválida (ver §8).
- **Limite de aceite de reprodutibilidade:** com `temperature=0` e mesmo input/versão, espera-se saída idêntica ou com **delta `riskScore` ≤ 5** entre execuções (o seed reduz, mas não elimina a variabilidade residual — ver riscos). Delta > 5 na mesma versão → alerta de sanidade.

### 7.3 Guardião de sanidade (fatos binários que o backend veta)

Independente do julgamento, o backend rejeita (→ `PROCESSING_FAILED` ou flag) quando:

| Fato binário | Condição |
|---|---|
| JSON inválido / fora do schema | falha de parse ou validação Zod do formato B |
| `riskScore` fora de 0–100 | `riskScore < 0 \|\| > 100` |
| `ai_confidence` fora de 0–1 | `ai_confidence < 0 \|\| > 1` |
| Classificação inconsistente com o score | `classification` não bate com as faixas da §4.1 |
| `finishReason != ok` | bloqueado/recusado/truncado |
| Invariantes semânticas (§4.2) violadas | ex.: eixo A `CRITICO` com `riskScore < 70` |
| Campos críticos ausentes | `axis` sem os 3 eixos, `riskScore` ausente |

---

## 8. Versionamento da rubrica e do prompt (P7)

### 8.1 Versões em jogo

| Artefato | Chave de versão | Exemplo v1 | Onde persiste |
|---|---|---|---|
| Rubrica (este doc) | `rubric_version` (semver) | `1.0.0` | `motor_config` / snapshot |
| Prompt (system+user) | `prompt_version` | `vistoria-v1` | `gemini_analyses` / snapshot |
| Schema JSON | `schema_version` | `format-b.1` | `motor_config` / snapshot |
| Modelo | `model_version` | `gemini-2.5-flash` | `gemini_analyses` / snapshot |

Toda alteração em qualquer um dos 4 muda a **combinação de versão** gravada no snapshot. Snapshot imutável ⇒ uma inspeção nunca é re-interpretada sob uma versão nova.

### 8.2 Política de evolução

- **Nova versão aplica a inspeções novas** — nunca re-processa o histórico automaticamente (re-processo é manual, explícito, e compara só versão↔versão).
- **Validação sem re-super do histórico:** antes de promover uma versão de rubrica/prompt, rodar o **golden set** (`rubric-test-cases.md`) e exigir:
  - casos determinísticos: classificação e `needs_human_review` **estáveis** entre versões;
  - casos de divergência: `needs_human_review=true` **preservado**;
  - `riskScore` por caso: **delta ≤ ±10** vs versão anterior (drift controlado; divergências maiores → revisar a rubrica, não aceitar).
- **Promoção:** `rubric_version`/`prompt_version` promovidos no `motor_config` (config-driven, mudança sem deploy) com changelog; o changelog documenta o que mudou na linguagem de domínio (ex.: "corrosão estrutural passou a exigir veredito ≥ ALTO").
- **Rejeição silenciosa proibida:** versão nova que quebra o golden set **não promove**.

---

## 9. Referências

- ADR-0001 (Gemini decision maker) · ADR-0002 (score 2 níveis) · ADR-0003 (formato B)
- `docs/design/motor-spec.md` §1.2 e §3 (P1–P3, P6–P7)
- `docs/wayfinder/tickets/motor-rubrica-score-vistoria.md` (ticket que este doc fecha)
- `docs/wayfinder/tickets/motor-regras-spec.md` (diretriz de falha crítica — superseded como fórmula)
- `docs/defog-synthesis.md` (estado da inspeção, gates de review, `evidence_assets`, `weather_snapshots`, `gemini_analyses`)
- Prompt v1 e schema: `docs/design/prompts/gemini-vistoria-v1.md`
- Casos: `docs/design/rubric-test-cases.md`
- Glossário: `CONTEXT.md` (raiz do repo)

---

## Anexo A — Catálogo de fatores por eixo (códigos estáveis)

Estes códigos alimentam `axis.<eixo>.factors[]` do formato B. O schema JSON do prompt v1 referencia estes enums.

**`physical_condition.factors[]`:**
`sem_anomalia_visivel`, `desgaste_leve`, `desgaste_moderado`, `desgaste_severo`, `vazamento_vestigio`, `vazamento_ativo`, `vazamento_critico`, `corrosao_superficial`, `corrosao_estrutural`, `dano_estrutural_cosmetico`, `dano_estrutural_funcional`, `dano_estrutural_critico`, `dano_componente_critico`, `pneu_careca`, `pneu_rasgado`, `obstrucao_visual`

**`operational_compliance.factors[]`:**
`checklist_integra`, `manutencao_atrasada`, `manutencao_em_dia`, `operador_nao_treinado`, `epi_ausente`, `estocagem_inadequada`, `amarras_ausentes`, `documentacao_desatualizada`, `falha_critica_declarada`

**`context.factors[]`:**
`clima_normal`, `clima_atencao`, `clima_critico`, `proximidade_agua`, `risco_inundacao`, `modo_campo`, `modo_transporte`, `telemetria_normal`, `telemetria_anomalia`, `dados_clima_indisponiveis`, `dados_telemetria_indisponiveis`

**`evidence_flags[]`** (flags de qualidade/evidência da vistoria, fora dos eixos):
`PHOTO_QUALITY_POOR_FRONT`, `PHOTO_QUALITY_POOR_LATERAL`, `PHOTO_QUALITY_POOR_SERIAL`, `PHOTO_MISSING`, `SERIAL_ILLEGIBLE`, `OBSTRUCTION`, `LOW_CONFIDENCE`, `CONTEXT_PARTIAL`
