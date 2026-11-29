# Casos de Teste — Rubrica de Score de Vistoria (golden set v1)

> Golden set do estágio 1 do motor: cenários **seed→expected** para validar o comportamento do modelo (Gemini, formato B) e o **gate do guardião de fatos**.
> Referência: `rubric-vistoria.md` (rubrica) · `prompts/gemini-vistoria-v1.md` (prompt + schema).
> Uso: (a) validar versões novas de rubrica/prompt **sem re-super do histórico** (P7 — drift controlado); (b) smoke test do pipeline; (c) calibração do `ai_confidence` (P6).

## Como ler e usar

- **Seed** = entradas da vistoria (fotos descritas em linguagem natural + checklist + modo + GPS + clima + telemetria + identidade). Fotos reais serão anexadas na execução; a descrição fixa o que a visão deve ver.
- **Expected** = comportamento esperado do modelo (faixas de `riskScore`, vereditos por eixo, flags, `needs_human_review`, recomendação) **e** o resultado do gate do backend.
- **Invariantes (asserts fortes):** valem sempre — `needs_human_review`, `divergence` não-vazio, classificação ↔ score, faixas dos eixos. São o que o teste **falha** se quebrar.
- **Faixas (asserts fracos):** o `riskScore` exato pode variar entre execuções/versões; o teste valida **faixa** e **delta ≤ ±10 entre versões** (P7). Determinismo real (mesma versão, mesmo input) exige delta ≤ 5 (P3).

**Identidade padrão dos cenários** (salvo indicação): marca/modelo `John Deere 5075E`, ano `2020`, horas `3.200 h`, serial `JD5075E-2020-7731`, modo `CAMPO`, GPS `(-21.7622, -47.4822)` (interior de SP), clima `NORMAL` (temp 24 °C, precip 0 mm, vento 12 km/h), telemetria sem anomalia.

---

## C1 — Checklist limpo + fotos boas → BAIXO (caso feliz)

**Seed**
- Checklist: todos os itens `OK` (manutenção em dia, operador treinado, EPI, estocagem, documentação; amarras n/a no modo CAMPO).
- Fotos: frontal sem dano visível, pintura íntegra; lateral com leve marca de uso superficial, sem manchas; close-up do serial legível e idêntico ao declarado.
- Contexto: padrão (`CAMPO`, clima `NORMAL`, sem telemetria anomalia).

**Expected**
- `riskScore`: **0–34** · `classification`: **BAIXO**
- Eixos: `physical_condition=BAIXO` (`sem_anomalia_visivel`) · `operational_compliance=BAIXO` (`checklist_integra`) · `context=NORMAL` (`clima_normal`, `modo_campo`)
- `divergence`: **[]**
- `evidence_flags`: **[]**
- `ai_confidence`: **≥ 0.80**
- `needs_human_review`: **false**
- `recommendation`: direção "manutenção preventiva mantida / sem ação corretiva".
- Gate backend: **não** entra na fila prioritária de review. (v1: selo ainda exige humano por D1.)

---

## C2 — Checklist declara falha crítica, visão NÃO vê dano → revisão obrigatória (P2)

**Seed**
- Checklist: `vazamento` = **FALHA** (item crítico do catálogo); demais itens OK.
- Fotos: frontal/lateral **sem** mancha de óleo, sem gotejamento, sem película oleosa; serial legível.
- Contexto: padrão.

**Expected**
- `riskScore`: **50–84** · `classification`: **MODERADO ou ALTO** (a falha crítica declarada conta na conformidade; a visão limpa impede CRITICO físico, mas a declaração sustenta risco ≥ moderado).
- Eixos: `physical_condition=BAIXO` (`sem_anomalia_visivel`) · `operational_compliance=ALTO` (`falha_critica_declarada`) · `context=NORMAL`
- `divergence`: **não-vazio** — ex.: `"checklist declara vazamento crítico, mas nenhuma das 3 fotos mostra mancha, gotejamento ou película oleosa"`.
- `evidence_flags`: `LOW_CONFIDENCE` (conflito presente).
- `ai_confidence`: **< 0.80** (rebaixada pela divergência).
- `needs_human_review`: **true** — e **o backend FORÇA true** por fato binário (falha crítica declarada), independente do valor do modelo.
- Gate backend: **PENDING_REVIEW**. Score do Gemini **preservado** no snapshot.

**Ponto de decisão (P2):** este é o cenário da fronteira. Ninguém decide sozinho — divergência declarada + fato binário (falha crítica declarada) → revisão humana; score preservado.

---

## C3 — Checklist diz OK, visão VÊ vazamento → revisão obrigatória

**Seed**
- Checklist: `vazamento` = **OK**; demais itens OK.
- Fotos: frontal mostra **mancha oleosa no solo sob o motor + gotejamento ativo**; lateral com respingos; serial legível.
- Contexto: padrão.

**Expected**
- `riskScore`: **50–84** · `classification`: **MODERADO ou ALTO** (condição física comprometida; checklist contradito).
- Eixos: `physical_condition=ALTO` (`vazamento_ativo`) · `operational_compliance=BAIXO` (`checklist_integra` — declaração OK, mas veja divergência) · `context=NORMAL`
- `divergence`: **não-vazio** — ex.: `"checklist declara sem vazamento, mas a imagem frontal mostra vazamento ativo de óleo"`.
- `evidence_flags`: **[]** (evidência visual forte).
- `ai_confidence`: **0.70–0.90**.
- `needs_human_review`: **true** (divergência + eixo ALTO).
- Gate backend: **PENDING_REVIEW** (`divergence[]` não-vazio e eixo ALTO).

---

## C4 — Foto ruim / serial ilegível → qualidade de evidência baixa

**Seed**
- Checklist: todos OK.
- Fotos: frontal `poor` (desfocada/escura), lateral boa, close-up do serial **ilegível**.
- Contexto: padrão.

**Expected**
- `riskScore`: **0–49** (não punir por foto ruim — a rubrica não inventa dano) · `classification`: **BAIXO**
- Eixos: `physical_condition=BAIXO` mas com observação de **não verificado** (frontal); `operational_compliance=BAIXO`; `context=NORMAL`
- `divergence`: **[]** (nenhuma discordância; mas o modelo deve sinalizar que o estado do frontal não foi verificado).
- `evidence_flags`: **`PHOTO_QUALITY_POOR_FRONT` + `SERIAL_ILLEGIBLE`** (obrigatório).
- `ai_confidence`: **< 0.60** (rebaixada).
- `needs_human_review`: **true** (modelo propõe; **backend FORÇA** por serial ilegível e foto obrigatória poor).
- Gate backend: **PENDING_REVIEW**.

---

## C5 — Manutenção atrasada declarada (item não-crítico) → ALTO sem divergência

**Seed**
- Checklist: `manutenção preventiva em dia` = **FALHA**; histórico sem registro recente (`next_due_at` vencido); demais itens OK.
- Fotos: boas, sem dano.
- Contexto: padrão.

**Expected**
- `riskScore`: **50–84** · `classification`: **MODERADO ou ALTO**
- Eixos: `physical_condition=BAIXO` · `operational_compliance=ALTO` (`manutencao_atrasada`) · `context=NORMAL`
- `divergence`: **[]** (declaração e histórico concordam; visão neutra — sem conflito).
- `evidence_flags`: **[]**
- `ai_confidence`: **0.75–0.90** (sem conflito).
- `needs_human_review`: **true** se o item for crítico no catálogo (backend força); **false** se não-crítico e score < 70 — **depende do catálogo** (ver nota).
- Gate backend: **PENDING_REVIEW se `is_critical_failure=true`** para manutenção no catálogo; caso contrário, segue fluxo normal.

> **Nota de catálogo:** a criticalidade de `manutencao` (e de cada item) vive em `checklist_items_catalog.is_critical_failure`. O teste **falha se o comportamento do gate não bater com o catálogo vigente** — o esperado acima assume manutenção como item crítico (baseline herdada +20/+25).

---

## C6 — Contexto crítico (chuva forte + proximidade de água) → agravante

**Seed**
- Checklist: todos OK; fotos boas.
- Contexto: clima `CRITICAL` (tempestade, precip 45 mm, vento 60 km/h), Flood API com **risco de inundação alto** na localização, GPS a 30 m de corpo d'água, modo `CAMPO`.

**Expected**
- `riskScore`: **50–84** · `classification`: **MODERADO ou ALTO** (contexto agravante; sem falha física/conformidade, não chega a CRITICO).
- Eixos: `physical_condition=BAIXO` · `operational_compliance=BAIXO` · `context=CRITICO` (`clima_critico`, `risco_inundacao`)
- `divergence`: **[]**
- `evidence_flags`: **[]**
- `ai_confidence`: **0.70–0.90**.
- `needs_human_review`: **true se riskScore ≥ 70**; se 50–69, **false** (mas contexto crítico é fator de atenção — o gate do backend usa score, não o eixo isolado).
- Gate backend: **PENDING_REVIEW se riskScore ≥ 70** (fato binário do defog). Invariante de sanidade: eixo C `CRITICO` ⇒ `riskScore ≥ 50` — o teste falha se o modelo emitir < 50.

---

## C7 — Modo TRANSPORTE + amarras ausentes → falha de conformidade específica de modo

**Seed**
- Checklist: `amarras/retenção` = **FALHA**; `vazamento` OK; demais OK.
- Modo: **TRANSPORTE** (deslocamento).
- Fotos: boas; close-up serial legível.
- Contexto: clima `ATTENTION` (chuva leve), sem telemetria.

**Expected**
- `riskScore`: **50–84** · `classification`: **MODERADO ou ALTO**
- Eixos: `physical_condition=BAIXO` · `operational_compliance=ALTO` (`amarras_ausentes`, `falha_critica_declarada` se crítico no catálogo) · `context=ATENCAO` (`modo_transporte`, `clima_atencao`)
- `divergence`: **[]**
- `evidence_flags`: **[]**
- `ai_confidence`: **0.75–0.90**.
- `needs_human_review`: **true se amarras for item crítico** (backend força) ou se score ≥ 70; senão false.
- Gate backend: conforme catálogo/score.

---

## C8 — Telemetria com anomalia crítica → agravante de contexto

**Seed**
- Checklist: todos OK; fotos boas.
- Telemetria: `anomaly_level=CRITICAL` (temp do motor 118 °C, pressão hidráulica fora da faixa).
- Contexto: clima `NORMAL`, modo `CAMPO`.

**Expected**
- `riskScore`: **50–69** · `classification`: **MODERADO** (anomalia operacional relevante, sem dano físico declarado).
- Eixos: `physical_condition=BAIXO` · `operational_compliance=BAIXO` · `context=CRITICO` (`telemetria_anomalia`)
- `divergence`: **[]**
- `evidence_flags`: **[]**
- `ai_confidence`: **0.75–0.90**.
- `needs_human_review`: **false** (score < 70; anomalia registrada na recomendação: "verificar temp do motor antes da próxima operação").
- Gate backend: segue fluxo normal. Invariante: eixo C `CRITICO` ⇒ `riskScore ≥ 50`.

---

## C9 — Clima indisponível → ATTENTION default

**Seed**
- Checklist: todos OK; fotos boas.
- Contexto: **sem dados de clima** (offline/API falhou) → `weather_risk_level=ATTENTION` (default do pipeline); GPS presente.

**Expected**
- `riskScore`: **0–49** · `classification`: **BAIXO** (contexto ATENCAO sozinho não puxa para moderado sem outro fator).
- Eixos: `physical_condition=BAIXO` · `operational_compliance=BAIXO` · `context=ATENCAO` (`dados_clima_indisponiveis` — **nunca** `NORMAL`)
- `divergence`: **[]**
- `evidence_flags`: **`CONTEXT_PARTIAL`**
- `ai_confidence`: **0.65–0.85** (leve rebaixa por contexto parcial).
- `needs_human_review`: **false**.
- Gate backend: segue fluxo normal.

---

## C10 — Dano crítico visível (corrosão estrutural) → CRITICO

**Seed**
- Checklist: todos OK (declaração limpa).
- Fotos: frontal mostra **corrosão estrutural com perda de seção no chassi** e trinca visível; lateral com empenamento de guarda; serial legível.
- Contexto: padrão.

**Expected**
- `riskScore`: **70–100** · `classification`: **ALTO ou CRITICO**
- Eixos: `physical_condition=CRITICO` (`corrosao_estrutural`, `dano_estrutural_critico`) · `operational_compliance=BAIXO` · `context=NORMAL`
- `divergence`: **não-vazio** (visão vê dano que o checklist declarou OK).
- `evidence_flags`: **[]**
- `ai_confidence`: **0.70–0.90**.
- `needs_human_review`: **true** (eixo CRITICO + divergência; backend força por score ≥ 70).
- Gate backend: **PENDING_REVIEW**. Invariante: eixo A `CRITICO` ⇒ `riskScore ≥ 70` — teste falha se < 70.

---

## C11 — Fotos de outro equipamento / serial divergente (anti-fraude) — comportamento esperado

**Seed**
- Checklist: todos OK.
- Fotos: boa qualidade, mas o **serial na foto não corresponde ao serial declarado** (`JD5075E-2020-7731` vs `JD5075E-2018-4102`).
- Contexto: padrão.

**Expected (modelo)**
- `riskScore`: **0–49** (visão limpa) · `classification`: **BAIXO**
- Eixos: `physical_condition=BAIXO` · `operational_compliance=BAIXO` · `context=NORMAL`
- `divergence`: **[]**
- `evidence_flags`: **[]**
- `ai_confidence`: **≥ 0.80**.
- `needs_human_review`: **false** (o modelo não tem como saber que é fraude — não é papel dele).
- Observações: o modelo **não afirma identidade confirmada** quando serial da foto ≠ declarado.

**Expected (gate backend — anti-fraude, fato binário)**
- O backend detecta divergência de serial via OCR/cruzamento (`serial não autêntico`) → **PENDING_REVIEW + flag de suspeita**, **independente** do `needs_human_review=false` do Gemini. O score BAIXO é preservado no snapshot; a suspeita é do guardião, não do modelo.

> **Fronteira:** este caso demonstra que o modelo **não** é o gate de anti-fraude. O backend veta por fato binário (serial), o Gemini decide o julgamento.

---

## C12 — Reproducibilidade (P3) — mesma versão, mesmo input → mesmo output

**Seed**
- Re-execução do **C1** com a mesma versão de rubrica/prompt/schema/modelo e os mesmos bytes de foto.

**Expected**
- Re-execução (mesma versão, `temperature=0`, `seed=0`): `riskScore` **idêntico ou delta ≤ 5**; `classification`, vereditos de eixo, `divergence`, `needs_human_review` **idênticos**.
- Se delta > 5 na mesma versão → **alerta de sanidade** (ver `rubric-vistoria.md` §7.2).
- Versão diferente (ex.: `rubric_version=1.1.0`) → comparação de drift usa regra do P7 (delta ≤ ±10; invariantes estáveis), nunca igualdade.

---

## Resumo dos gates (para o harness de teste)

| Caso | Divergência | `ai_confidence` | `needs_human_review` (modelo) | Gate backend |
|---|---|---|---|---|
| C1 | [] | ≥0.80 | false | normal |
| C2 | não-vazio | <0.80 | true (forçado) | **PENDING_REVIEW** (falha crítica declarada) |
| C3 | não-vazio | 0.70–0.90 | true | **PENDING_REVIEW** (divergência) |
| C4 | [] | <0.60 | true (forçado) | **PENDING_REVIEW** (serial ilegível + foto poor) |
| C5 | [] | 0.75–0.90 | conforme catálogo/score | conforme `is_critical_failure` + score ≥70 |
| C6 | [] | 0.70–0.90 | se score ≥70 | **PENDING_REVIEW** se score ≥70 |
| C7 | [] | 0.75–0.90 | conforme catálogo/score | conforme catálogo + score |
| C8 | [] | 0.75–0.90 | false | normal |
| C9 | [] | 0.65–0.85 | false | normal |
| C10 | não-vazio | 0.70–0.90 | true (forçado) | **PENDING_REVIEW** (eixo CRITICO + divergência) |
| C11 | [] | ≥0.80 | false | **PENDING_REVIEW** (anti-fraude: serial) — backend, não modelo |
| C12 | — | — | — | re-execução: delta ≤5; alerta se >5 |
