# Spec — Perfil do Equipamento (estágio 2 do motor, Gemini decision maker)

> Fechamento do **estágio 2 do motor**: como o Gemini consolida as **últimas N vistorias** e emite o **perfil do equipamento** (ADR-0002). Este documento resolve as perguntas **P4** (formato e janela) e **P5** (quando recomputar) do `docs/design/motor-spec.md` §3.
>
> Base ancorada: ADR-0001 (Gemini é o decision maker; backend é guardião de fatos) · ADR-0002 (score em 2 níveis: vistoria = evento, perfil = ativo) · ADR-0003 (saída estruturada formato B) · `CONTEXT.md` (glossário) · `motor-spec.md` §1.2 (formato B) e §1.4 (guardião) · `docs/defog-synthesis.md` §4 (ciclo de vida do Selo) · `docs/wayfinder/tickets/data-model-3nf.md` (`equipment_profiles`).
>
> Termos em pt-BR segundo o glossário: **score de vistoria** (evento) ≠ **perfil do equipamento / score do ativo** (ativo). `riskScore`/`latestRiskScore` do protótipo estão aposentados.

---

## 0. Resumo (leitura em 30 segundos)

- O perfil do equipamento é um **veredito do ativo ao longo do tempo**, emitido pelo Gemini a partir dos **fatores estruturados** (formato B) das últimas N vistorias — **não** das fotos cruas.
- Janela: **últimas 5 vistorias válidas** (N=5) dentro de **12 meses**, config-driven; só entram vistorias **fechadas com snapshot válido**. Equipamento novo (1 vistoria) → perfil **provisório** (sem tendência, sem elegibilidade plena).
- Saída (perfil formato B análogo): `asset_score` 0–100 + classificação + tendência + conformidade consistente + `history_flags` + elegibilidade do Selo + recomendação + `ai_confidence`.
- Recompute por **evento** (vistoria fechada) + **sob demanda** com cache + **job diário** como rede de segurança; **idempotente** e **materializado como snapshot imutável** (`equipment_profiles`, hash chain por equipamento) — não derivado a cada leitura.
- O perfil decide `seal_eligible` (recomendação do ativo); na v1 o Selo ainda exige decisão humana (defog D1). A elegibilidade é **propriedade do perfil, não da vistoria** (CONTEXT.md).

---

## 1. Princípios ancorados

1. **Gemini decide o perfil.** O backend não compõe pesos de tendência, consistência ou elegibilidade (ADR-0001). O backend **fornece os fatos** (status, flags, janela, fatores imutáveis) e **veta por fato binário** (sanidade, estado, idempotência, imutabilidade).
2. **O perfil lê os fatores já estruturados** do formato B das vistorias (ADR-0003: "O passo de perfil lê os fatores do histórico das últimas N vistorias"). Ele **não re-julga fotos**.
3. **Elegibilidade do Selo é propriedade do perfil**, não da vistoria (CONTEXT.md, Flagged ambiguities). Uma vistoria isolada boa não qualifica o ativo se a história é inconsistente.
4. **Nenhuma decisão silenciosa.** Vistoria `PENDING_REVIEW` não entra na consolidação; o perfil reporta `awaiting_review`. Divergência recorrente checklist × visão e rejeição/fraude viram `history_flags` que o Gemini **deve** considerar.
5. **Snapshot imutável, não derivado.** O perfil é output de modelo com raciocínio — precisa ser materializado e auditável, não re-derivado a cada leitura.

---

## 2. Política de janela N

### 2.1 Parâmetros (config-driven em `motor_config`, não fórmula fixa)

| Parâmetro | Valor proposto | Âncora |
|---|---|---|
| `WINDOW_N` | **5** vistorias | CONTEXT.md (diálogo de exemplo: "as últimas 5 vistorias") |
| `WINDOW_DAYS` | **365** (12 meses) | Alinhado à validade do Selo (defog D2 / C4: `valid_until = occurred_at + 12m`) e ao estado `SEAL_EXPIRED` |
| `MIN_FOR_TREND` | **2** | Tendência exige ≥2 pontos comparáveis |
| `MIN_FOR_ELIGIBILITY` | **2** | Elegibilidade plena exige base de consistência |

### 2.2 Seleção

1. **Critério de inclusão (vistorias que contam):** vistorias com `score_snapshots` **válido** (passou no guardião de fatos — sanidade + anti-fraude básica) **E** `inspections.status` em estado **terminal**:

   - `APPROVED_SEAL` — vistoria aprovada (humano, v1) → inclui.
   - `REJECTED` — vistoria recusada → **inclui** como ponto de história (carrega sinal de risco); o status vira `history_flag`. O Gemini decide como ponderar; o backend só fornece o fato.
   - `RE_INSPECTION_REQUESTED` — vistoria que exigiu re-inspeção → **inclui** como ponto de história (mesma lógica do `REJECTED`).
   - `SUPERSEDED` — vistoria aprovada que virou histórico (nova inspeção decidida) → **inclui**.

2. **Excluídas:** `DRAFT`, `SUBMITTED`, `PROCESSING`, `FAILED_UPLOAD`, `PROCESSING_FAILED` (não fechadas/falhas) e `PENDING_REVIEW`.

   - **`PENDING_REVIEW`:** **não entra na consolidação** (princípio 4 — nenhuma decisão silenciosa). A vistoria pendente mais recente é reportada em `latest_pending_review` no payload de entrada, e o perfil marca `awaiting_review=true`. Quando o revisor decide, a vistoria fecha → dispara recompute → o perfil passa a incluí-la.

3. **Ordenação e corte:** das vistorias incluídas, ordena por `occurred_at desc` e pega as primeiras `WINDOW_N` dentro do horizonte de `WINDOW_DAYS`. Mais que N no horizonte → usa as N mais recentes. Menos que N → usa as que existirem (não "inventa" vistorias).

### 2.3 N pequeno (equipamento novo)

- **0 vistorias:** perfil **inexistente**; `equipment.status = NEEDS_INITIAL_INSPECTION`; sem `asset_score`, sem `seal_eligible`. O endpoint de perfil retorna `null`/`404` com motivo.
- **1 vistoria:** perfil **provisório** —
  - `asset_score` e `asset_classification` ancorados na única vistoria (o Gemini consolida a partir dela), mas
  - `trend = INSUFICIENTE` (sem base temporal; exige ≥`MIN_FOR_TREND`),
  - `seal.eligible = false` (falta base de consistência; exige ≥`MIN_FOR_ELIGIBILITY`),
  - `compliance.consistent = null`/`false` com observação "base insuficiente",
  - recomendação: aguardar 2ª vistoria **ou** decisão humana para o primeiro Selo (na v1 o Selo sempre passa por humano — defog D1).
- O Gemini **nunca** pode preencher tendência com 1 ponto: `trend` só admite `MELHORANDO|PIORANDO|ESTAVEL` com ≥2 pontos.

---

## 3. Input do perfil: fatores estruturados do formato B (RECOMENDADO)

### 3.1 Decisão

O perfil consome **os fatores estruturados já persistidos** das vistorias (formato B: `risk_score`, classificação, vereditos por eixo + observações, divergências, flags de evidência, `ai_confidence`, `needs_human_review`, resumo do checklist, nível de risco do clima) — **não** re-analisa as fotos cruas.

### 3.2 Trade-off (custo × fidelidade × privacidade) e justificativa

| Eixo | Re-analisar cru (N×3 fotos) | **Ler fatores estruturados (recomendado)** |
|---|---|---|
| **Custo** | N×3 fotos × chamada vision (tokens de imagem dominam) | 1 chamada texto com N JSON pequenos; redução de ~15× em tokens de imagem |
| **Fidelidade** | Cria uma **segunda opinião** sobre a mesma foto; risco de divergir do veredito imutável armazenado (qual vale?) | Âncora no veredito que foi **persistido e imutável** — sem "deriva de opinião" entre snapshot e perfil; a trilha auditável permanece coerente |
| **Privacidade (LGPD)** | Re-processa fotos com possível identificação em cada recompute | Consome só os fatores textuais já extraídos + status; menor superfície de exposição e retenção |

- **Consistência com ADR-0003:** o ADR já fixa que "o passo de perfil lê os fatores do histórico das últimas N vistorias".
- **Determinismo/auditoria:** o raciocínio do perfil pode citar o fator exato ("desgaste progressivo na esteira", vistoria de 2026-08-10) sem depender de re-render de imagem.
- **Válvula de escape (excepcional, não default):** se o perfil precisar inspecionar um `evidence_asset` específico para resolver um `history_flag` (ex.: confirmar suspeita de vazamento), pode referenciar a foto via **signed URL sob demanda**, com **gate de custo/privação do guardião** (rate limit + log + justificativa). Não é o caminho padrão e deve ser raro.

### 3.3 Payload de entrada (fatos que o backend fornece)

- Identidade do equipamento: id, marca, modelo, ano, horas totais, modo default.
- Política de janela aplicada: `n_max`, `days_max`, `min_for_trend`, `min_for_eligibility`, contagem incluída.
- Para **cada vistoria da janela** (ordenada por `occurred_at`): `inspection_id`, `occurred_at`, `status`, `rubric_version` (semver, do snapshot) + `prompt_version`, `risk_score`, `classification`, fatores por eixo (verdict + `factors[]` + observações — `factors[]` = códigos estáveis do Anexo A da rubrica, C11), `divergence[]`, `evidence_flags[]`, `ai_confidence`, `needs_human_review`, resumo do checklist (itens passados/falhos, `critical_failures_count`), `weather_risk_level`.
- `latest_pending_review` (se houver): id + `occurred_at` + status (não entra na janela, só reportado).
- `history_facts[]` (fatos do guardião, independentes do julgamento): phash duplicado, GPS divergente, serial não autêntico, EXIF ausente, foto ilegível — com `occurred_at` e severidade.

---

## 4. Saída do perfil — contrato JSON (perfil formato B análogo)

Analogia ao formato B do estágio 1 (ADR-0003): o modelo decide **com o raciocínio à mostra**. Onde o formato B julga o evento, o perfil julga o **ativo**.

```jsonc
{
  "asset_score": 55,                  // 0–100, score do ativo — decidido pelo modelo
  "asset_classification": "MODERADO", // BAIXO | MODERADO | ALTO | CRITICO
  "trend": "PIORANDO",                // MELHORANDO | PIORANDO | ESTAVEL | INSUFICIENTE
  "trend_basis": "3 pontos (2025-11, 2026-03, 2026-08)",
  "axis_summary": {
    "physical_condition":    { "trend": "PIORANDO", "consistent": true,  "observations": ["desgaste progressivo na esteira (2026-03 e 2026-08)"] },
    "operational_compliance":{ "trend": "ESTAVEL",  "consistent": false, "observations": ["manutenção declarada OK mas imagem sugere atraso — divergência recorrente"] },
    "context":               { "trend": "ESTAVEL",  "consistent": true,  "observations": ["sem agravantes ambientais recorrentes"] }
  },
  "compliance": {
    "consistent": false,
    "consistent_axis": ["physical_condition", "context"],
    "inconsistent_axis": ["operational_compliance"],
    "observations": ["divergência checklist×visão em 3 de 5 vistorias (manutenção)"]
  },
  "history_flags": [
    { "code": "DIVERGENCE_RECURRENT", "severity": "CRITICAL", "detail": "divergência checklist×visão em 3 de 5 vistorias", "blocking": true },
    { "code": "REJECTED_RECENT",      "severity": "WARNING",  "detail": "vistoria rejeitada em 2026-06-01", "blocking": false }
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

### 4.1 Semântica de cada campo

- `asset_score` / `asset_classification` — o risco do **ativo** (não do evento). O Gemini ancora no score de vistoria mais recente e ajusta pela história (tendência, consistência, flags). `0–100`, índice de risco operacional, **não** probabilidade de sinistro (ADR-0002).
- `trend` — evolução entre vistorias; `INSUFICIENTE` quando < `MIN_FOR_TREND`. `trend_basis` cita os pontos usados (auditabilidade).
- `axis_summary.*` — consolidação **por eixo** (mesmos eixos do formato B): tendência do eixo, consistência entre vistorias, observações que citam as vistorias-fonte.
- `compliance` — **conformidade consistente** (ADR-0002): os mesmos itens de checklist passam/falham de forma estável? Divergências se repetem? Eixos que oscilam sem explicação = inconsistência.
- `history_flags[]` — fatos/história que o modelo decidiu sinalizar: rejeição recente, fraude, divergência recorrente, `critical_failures` no período, selo anterior revogado, etc. `blocking=true` = flag que por si só impede elegibilidade (o modelo justifica em `seal.reason`).
- `seal` — **elegibilidade do Selo** (recomendação do ativo). `eligible` é a resposta do Gemini; `blocking_flags` lista o que travou; `reason` explica.
- `recommendation` — ação sugerida ao produtor/revisor.
- `awaiting_review` — `true` quando a vistoria mais recente ainda está `PENDING_REVIEW` (não entrou na janela).
- `ai_confidence` / `needs_human_review` — confiança do modelo e se o próprio perfil recomenda revisão humana antes de qualquer decisão de Selo (alimenta a fila de review; **não** decide o score).

### 4.2 Fronteira do guardião (fatos binários sobre a saída)

O backend **veta** (não julga) se: `asset_score` fora de 0–100, JSON inválido, enum inválido, `finishReason != ok`, campos obrigatórios ausentes, `trend != INSUFICIENTE` com janela de 1 ponto (fato derivado de `window.included_count`), `seal.eligible=true` com `history_flags[].blocking=true` **declarado** (o modelo não pode se contradizer), `seal.eligible=true` com `window.included_count < MIN_FOR_ELIGIBILITY`. Tudo o mais é julgamento do Gemini.

---

## 5. Quando recomputar, idempotência e imutabilidade

### 5.1 Gatilhos

1. **Evento primário — vistoria fechada:** quando uma inspeção transita para estado **terminal** com `score_snapshots` válido (`APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED | SUPERSEDED`), o backend enfileira a recomputação do perfil. É o momento em que a janela muda de fato. O revisor que abrir um dossiê `PENDING_REVIEW` vê o perfil "até a última vistoria fechada" — honesto e estável.
2. **Sob demanda (leitura):** `GET /api/equipment/:id/profile` **serve o snapshot vigente** (nunca bloqueia a leitura em chamada Gemini). Se o snapshot estiver ausente ou `stale` (ex.: recompute falhou), dispara recompute **assíncrono** e retorna o vigente com `stale: true` (ou `null` se nunca houve perfil).
3. **Job diário (BullMQ cron) — rede de segurança:** reprocessa perfis cujo recompute falhou (retry) e reconfere equipamentos com pendências antigas. **Não é o driver principal**; cobre falha de job perdido.

### 5.2 Idempotência

- Job com `jobId` determinístico derivado dos inputs (`equipment_id + recompute_key`), onde `recompute_key = sha256(inspection_ids na janela + reason)`. Reprocessar o mesmo evento não duplica.
- No banco: `equipment_profiles` com **índice parcial `UNIQUE(equipment_id) WHERE superseded_by IS NULL`** (espelho do padrão `seals_one_active`). Se já existe perfil vigente com o mesmo `recompute_key` → **no-op (200, não erro)**.
- Transação única: INSERT do novo perfil + UPDATE do anterior (`superseded_by = novo_id`). Retry = read do existente. Mesma chave com corpo diferente → 409 (via `idempotency_keys`).

### 5.3 Snapshot imutável (não derivado)

- O perfil é **materializado como snapshot append-only** na tabela `equipment_profiles`, **não** derivado a cada consulta.
- **Por que não derivar:** é output de modelo com raciocínio; mesmo com `temperature` baixa não é bit-reproduzível sob demanda. Materializar preserva a trilha auditável do "veredito do ativo ao longo do tempo" — o **score-over-time do Dossiê** (ADR-0002) lê o **histórico de `equipment_profiles`** (cada recompute vira um ponto), não re-deriva na leitura pública do comprador (custo + não-auditável).
- **Hash chain por equipamento:** `row_hash = sha256(canonical row)`; `prev_hash = row_hash do perfil anterior`; a linha vigente ancora a história. **Trigger bloqueia UPDATE/DELETE** exceto `superseded_by` (coluna de workflow, como `inspections.status`).
- **Determinismo (complementar):** com os MESMOS inputs e mesma `profile_version` (C10), o perfil deve ser estável (`temperature 0.2`, schema fixo) — testável com `seed → expected`, mas a garantia de integridade é o snapshot, não o determinismo.

### 5.4 Evolução da rubrica (P7, perfil)

- O contrato carrega `profile_version` (schema do perfil) e cada vistoria da janela carrega `rubric_version` (schema do estágio 1).
- Mudança de rubrica de perfil → novo `profile_version`; **não se re-supera o histórico** (P7): snapshots antigos permanecem como história; recomputes novos usam a versão nova. Re-derivação completa do histórico é **decisão do dono** (custo × necessidade de auditoria) — fica em Open Questions.

---

## 6. Relação com o Selo

### 6.1 Quem decide o quê

| Camada | Decide | Não decide |
|---|---|---|
| **Perfil (Gemini)** | `seal.eligible` — o **ativo** está qualificado (história, consistência, tendência, flags) | O certificado, o ciclo de vida, o override |
| **Guardião de fatos (backend)** | Fatos binários (sanidade, estado, idempotência, imutabilidade, anti-fraude) | Pesos, tendência, elegibilidade |
| **Revisor humano (v1)** | Emitir/recusar o Selo (`reviewer_decisions`) | Score do ativo |
| **Selo (`seals`)** | Ciclo de vida do certificado (ACTIVE → EXPIRED/SUPERSEDED/REVOKED) | Elegibilidade |

### 6.2 Fluxo de emissão

1. O perfil vigente do equipamento emite `seal.eligible`.
2. `seal.eligible=true` → equipamento é **candidato** (pré-classificado pelo motor). O reviewer vê o bloco "Por que este equipamento está qualificado/bloqueado?" (vem de `seal.reason` + `history_flags` + `axis_summary`).
3. Na **v1**, todo Selo exige **decisão humana** (defog D1): o reviewer decide `APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED`.
4. `APPROVED_SEAL` → emissão do Selo na transação única idempotente do defog §4.1, com `score_snapshot_id` da **vistoria aprovada** (a âncora de evidência do certificado) e `reviewer_decision_id`.
5. `seal.eligible=false` → **sem Selo**, com motivo auditável (`seal.reason`). Reviewer pode aprovar com **override** (defog D3: `override_reason` obrigatório + `override_by_human=true`) — decisão do dono, já registrada.

### 6.3 Regras de borda

- **`awaiting_review=true`:** a vistoria mais recente ainda é `PENDING_REVIEW` → um **novo** Selo aguarda a decisão; o perfil pode continuar `eligible` pela história, mas a emissão fica bloqueada até a pendência fechar.
- **Deterioração detectada no recompute:** perfil piorando → **não emite** novo Selo e sinaliza `recommendation`. O Selo ativo **coexiste** até `valid_until` (defog D16); só **falha crítica nova** (sistema) ou **fraude confirmada** (revisor) revogam (defog D4).
- **Correção ao defog §4.1:** no defog pré-pivô, `sealEligible` era decidido pelo motor determinístico no `score_snapshots`. Sob ADR-0001, **quem decide `seal.eligible` é o Gemini no perfil**; o snapshot guarda os fatos da inspeção. A antiga fórmula de elegibilidade (ex.: `riskScore ≤ 65`) está **aposentada** — não é peso de backend.

---

## 7. Implicações de modelo de dados (`equipment_profiles`)

DDL ilustrativo (base: `data-model-3nf.md` — entidade `equipment_profiles`):

```sql
CREATE TABLE equipment_profiles (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(), -- uuidv7
  equipment_id          uuid NOT NULL REFERENCES equipment(id),
  recompute_reason      text NOT NULL,  -- SNAPSHOT_CLOSED | MANUAL_READ | DAILY_JOB
  recompute_key         text NOT NULL,  -- sha256(window inspection_ids + reason) → idempotência
  config_hash           text NOT NULL,  -- hash do motor_config (N, dias, mínimos) — C2
  profile_version       text NOT NULL,  -- schema/rubrica do perfil (ex.: 'perfil-v1') — C10 (NÃO rubric_version)
  window                jsonb NOT NULL, -- {included_count, min_at, max_at, pending_review_count}
  verdict_json          jsonb NOT NULL, -- saída completa do perfil (formato §4) — C2
  asset_score           int  NOT NULL CHECK (asset_score BETWEEN 0 AND 100),     -- C1: NUNCA profile_score/riskScore
  asset_classification  text NOT NULL CHECK (asset_classification IN ('BAIXO','MODERADO','ALTO','CRITICO')),
  trend                 text NOT NULL CHECK (trend IN ('MELHORANDO','PIORANDO','ESTAVEL','INSUFICIENTE')),
  seal_eligible         boolean NOT NULL DEFAULT false,   -- canônico (contracts-canonicos §2.3)
  ai_confidence         numeric(3,2) CHECK (ai_confidence BETWEEN 0 AND 1),
  needs_human_review    boolean NOT NULL DEFAULT false,   -- canônico (contracts-canonicos §2.3)
  model                 text NOT NULL,
  model_version         text NOT NULL,
  finish_reason         text CHECK (finish_reason IN ('OK','MAX_TOKENS','SAFETY','RECITATION','OTHER')),
  row_hash              text NOT NULL UNIQUE,
  prev_hash             text,
  superseded_by         uuid,           -- workflow: antigo vigente → novo
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (recompute_key)
);
CREATE UNIQUE INDEX equipment_profiles_one_current ON equipment_profiles (equipment_id)
  WHERE superseded_by IS NULL;           -- no máximo 1 perfil vigente por equipamento
-- Trigger de imutabilidade: bloqueia UPDATE/DELETE exceto em superseded_by.
```

- **`score_snapshots.seal_eligible` (defog §2.2) deve ser descontinuado** — a decisão de elegibilidade sobe para o perfil. Flag para o ticket `data-model-3nf` (Open Questions).
- **Dossiê / score-over-time:** lê o histórico de `equipment_profiles` (perfil ao longo do tempo) + snapshots de vistoria da janela atual (insumo). O comprador vê o perfil, não a última vistoria (CONTEXT.md).
- **`equipment.status`** continua sendo espelho derivado da inspeção/selo corrente (defog §2.1); o recompute de perfil não é dono do status, mas alimenta a elegibilidade que destrava o Selo.

---

## 8. Open Questions (dependem do dono / de tickets paralelos)

1. **Rubrica de vistoria (estágio 1) — semântica dos eixos.** O perfil herda a linguagem dos eixos (condição física, conformidade operacional, contexto) definida pela rubrica de vistoria (`motor-rubrica-score-vistoria`). Este design não redefine o que conta como "desgaste/vazamento/corrosão" — consolida os vereditos prontos.
2. **N e janela (5 vistorias / 12 meses) e `MIN_FOR_ELIGIBILITY=2`.** Valores propostos, config-driven; calibração é decisão de negócio (ex.: permitir 1º Selo com 1 vistoria após revisão humana forte?).
3. **Tratamento de `PENDING_REVIEW` na janela.** Proposta: excluir da consolidação e reportar em `awaiting_review`. Alternativa (se o dono preferir): incluir a pendente como ponto provisório — exige definir como o perfil lida com veredito não-fechado.
4. **Threshold de `ai_confidence` do perfil para revisão humana obrigatória (motor-spec P6).** **Resolvido (C7):** `< 0,60 → needs_human_review=true` (canônico, config-driven).
5. **Enum de classificação: `BAIXO|MODERADO|ALTO|CRITICO` (motor-spec §1.2) vs `BAIXO_RISCO|RISCO_MODERADO|ALTO_RISCO|CRITICO` (DDL do defog §2.2).** **Resolvido (C1):** adota `BAIXO|MODERADO|ALTO|CRITICO`; ver `contracts-canonicos.md`.
6. **Re-derivação do histórico quando a rubrica mudar (P7).** Proposta: não re-superar; novo `profile_version` para recomputes novos. Re-super completo é decisão do dono (custo × auditoria).
7. **Descontinuar `score_snapshots.seal_eligible`.** **Resolvido (C12/ADR-0002):** elegibilidade SÓ em `equipment_profiles.seal_eligible`; `score_snapshots` não tem `seal_eligible`.
8. **Válvula de escape de foto sob demanda (custo/privação).** Quando o perfil pode abrir um `evidence_asset` via signed URL para resolver um `history_flag` — limites de frequência/justificativa a definir (guardião).

---

## 9. Referências

- ADR-0001 (Gemini decision maker) · ADR-0002 (score 2 níveis) · ADR-0003 (formato B)
- `docs/design/motor-spec.md` §1.3, §3 P4–P5, §4 (contradições a corrigir)
- `CONTEXT.md` (glossário; elegibilidade = propriedade do perfil)
- `docs/wayfinder/tickets/perfil-equipamento-gemini.md` · `dossie-selo-qr.md` · `data-model-3nf.md` · `antifraude-camadas.md`
- `docs/defog-synthesis.md` §2 (modelo de dados), §4 (Selo/QR/Dossiê), §5 (decisões do dono)
- Prompt do estágio 2: `docs/design/prompts/gemini-perfil-v1.md`
