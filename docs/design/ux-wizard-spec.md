# Spec UX — Sompo Field Risk (F3 · frontend)

> **Propósito.** Desbloquear o F3 (frontend) com uma especificação tela a tela, mapeada para o contrato de API (`docs/design/api-contract.md`) e para a máquina de estados e contratos canônicos (`docs/design/contracts-canonicos.md`). O frontend é consumidor fiel: **nunca inventa campo de contrato**, nunca envia julgamento de IA, e trata o backend como **guardião de fatos**.
>
> **Escopo.** Documento de produto/UX. **Nenhum código é definido aqui** — `server/` e `src/` são de outros agentes. Este arquivo é a referência de UX para o F3.
>
> **Terminologia canônica** (per `CONTEXT.md` + `contracts-canonicos.md`): **score de vistoria** (evento, `riskScore`), **perfil do equipamento** (ativo, `assetScore`), **formato B**, **guardião de fatos**, **Selo Sompo (CPC)**, **Dossiê de Saúde**. Enums em maiúsculas (`CAMPO`, `FRONT_VIEW`, `APPROVED_SEAL`, `BAIXO`) são os valores do contrato; a UI exibe rótulo acentuado em pt-BR (ex.: `ALTO` → "Alto").

---

## 0. Design tokens e princípios de UI

### 0.1 Design tokens FIAP (fonte: `src/index.css`)

| Token | Valor | Uso |
|---|---|---|
| `--bg` | `#1C1C1C` | fundo global (dark) |
| `--bg2` | `#2D2D2D` | superfícies: cards, header, modais |
| `--line` | `#3A3A3A` | bordas, divisórias |
| `--text` | `#FFFFFF` | títulos e texto de alto contraste |
| `--body` | `#E0E0E0` | corpo de texto |
| `--muted` | `#8A8A8A` | texto secundário, placeholders, metadados |
| `--accent` | `#ED1165` | magenta — ação primária, foco, marca |
| `--green` | `#4ADE80` | sucesso / selo ativo |
| `--font` | `Montserrat` | fonte única (fallback Segoe UI, system-ui) |

Regra de estilo: **zero border-radius** em todos os elementos interativos e cards. Tipografia grande (botões de checklist ≥ 48px de altura), contraste AA, ícones sempre acompanhados de texto — requisito de baixa literacia rural.

### 0.2 Princípios de produto

1. **Offline-first, nunca bloquear a vistoria.** A captura (checklist + fotos + contexto) acontece 100% no device. Rede só é necessária para sincronizar.
2. **Não confiar em `navigator.onLine`.** Usar resultado real das chamadas (sucesso/erro de rede) + health-check leve para decidir "online/offline". A fila local é o estado de verdade.
3. **O backend é guardião de fatos.** O frontend envia **somente evidência bruta** (checklist + contexto + IDs de evidência confirmadas). Nenhum campo de julgamento (`riskScore`, `classification`, `axis`, `divergence`, `aiConfidence`, `needsHumanReview`, `recommendation`, `verdict`, `score`) aparece no payload — o Zod estrito do servidor rejeitaria com 400.
4. **Idempotência e imutabilidade são contratuais.** `clientRequestId` (vistoria) e `uploadId`/`Idempotency-Key` (evidência) garantem retry seguro. O frontend **reusa a mesma chave** em retries.
5. **LGPD desde o design.** Consentimento explícito antes da captura; **EXIF removido no device**; fotos nunca trafegam em JSON (só presigned PUT); dossiê público é DTO filtrado.
6. **Prévia local ≠ veredito.** O "resultado" do passo 4 é a **prévia local do score de vistoria** (indicação imediata ao operador). O **score final vem do backend** (Gemini estágio 1) quando a rede volta — a prévia local não decide nada.

---

## 1. Arquitetura do cliente offline-first

### 1.1 Armazenamento local (IndexedDB)

| Store | Conteúdo |
|---|---|
| `drafts` | vistoria em andamento (resumível): `clientRequestId`, `equipmentId`, `farmId`, `operationMode`, `occurredAt`, `gps {lat,lng,accuracyM}`, `checklist [{itemCode,passed}]`, fotos por slot (blobs), `syncState` |
| `evidence` | registro por slot: `slot`, `uploadId`, `s3Key`, `presignedUrl`+expiração, `sha256` local, `sizeBytes`, bloco, `status` local (`CAPTURED` → `SIGNED` → `UPLOADED` → `CONFIRMED`) |
| `outbox` | fila de jobs de sincronização: `type ∈ {SIGN_UPLOAD, CONFIRM, SUBMIT_INSPECTION}`, `payload`, `retries`, `nextAttemptAt`, `status ∈ {PENDING, SYNCING, NEEDS_ATTENTION, DONE, FAILED}` |
| `catalog_cache` | cache de `GET /api/equipment`, `GET /api/farms`, catálogo de checklist (para funcionar offline no passo 1/2) |
| `settings` | consentimento LGPD registrado, `appId`, `deviceId` persistido |

- `clientRequestId` é um **uuidv7 gerado no device no início do wizard** (Passo 1) e nunca muda até a vistoria ser aceita pelo backend (`POST /api/inspections` retorna 200/201). É a âncora de idempotência.
- `deviceId` é gerado uma única vez e persistido (sidecar). Nunca contém dado pessoal.
- O rascunho **não é enviado ao servidor** como DRAFT: a transição `DRAFT → SUBMITTED` acontece **no servidor**, dentro do `POST /api/inspections` (o servidor insere `DRAFT` e transiciona para `SUBMITTED` no mesmo handler). O `DRAFT` local do IndexedDB é persistência de UX, não um estado de API exposto ao operador.

### 1.2 Fila de sincronização (outbox)

Ordem de processamento por vistoria:

```
1. SIGN_UPLOAD  (por slot)   → POST /api/evidence/sign-upload  → uploadId + presignedUrl
2. UPLOAD_PUT   (por slot)   → PUT direto no S3 (presigned, expira ~5 min)
3. CONFIRM      (por slot)   → POST /api/evidence/confirm      → evidenceId, status QUEUED
4. SUBMIT_INSPECTION         → POST /api/inspections           → id, status SUBMITTED
```

Regras:
- **Progresso visível**: cada slot e o passo de submit têm badge local (`Pendente`, `Enviando…`, `Feito`, `Atenção`). Nunca esconder a fila.
- **Retry**: automático com backoff (ex.: 1s, 5s, 30s, 2min, 10min) + **retry manual** (toque em "Tentar novamente" no item com `NEEDS_ATTENTION`).
- **Idempotência do client**:
  - `SUBMIT_INSPECTION`: reusa o mesmo `clientRequestId` → retry devolve 200 com a inspeção existente (sem duplicar).
  - `CONFIRM`: reusa o mesmo `uploadId` → `UNIQUE(upload_id)`, re-confirm é no-op 200.
  - `SIGN_UPLOAD`: envia header `Idempotency-Key` (ver §10, questão em aberto sobre a semântica exata de retry do `sign-upload`).
- **Nunca descartar a fila** ao fechar o app; a fila é re-hidratada no próximo boot.
- **Dependência forte**: `SUBMIT_INSPECTION` só roda quando os 3 slots estão `CONFIRMED`. Se qualquer foto ficar `FAILED`/`NEEDS_REVIEW`, a inspeção não é submetida até re-upload ou decisão (espelha a regra do backend: evidência não-`DONE` → `EVIDENCE_NOT_READY` 422).

### 1.3 Detecção de conectividade

- Sonda ativa: `GET /api/health` com timeout curto quando a UI precisa saber online/offline (ex.: botão "Enviar agora").
- Sonda passiva: resultado real de qualquer chamada de API (erro `TypeError: fetch failed`/`NetworkError` → marca offline e enfileira).
- A UI mostra um **indicador global** (topo): "Online" / "Offline — as vistorias serão enviadas quando houver conexão".

---

## 2. Wizard de vistoria em 4 passos

> Fluxo móvel, mobile-first. Um **stepper** no topo (1·2·3·4) com progresso e retomada: o operador pode sair e voltar; o rascunho persiste no IndexedDB. Transição visual com animação discreta (fade), sem atrito.

### 2.0 Resumo do fluxo e da máquina de estados

```
[Passo 1] identidade + modo + GPS ──► [Passo 2] checklist ──► [Passo 3] 3 fotos ──► [Passo 4] contexto + revisão + consentimento
                                                                                              │
                                                                                              ▼
                                                                                   SUBMIT (enfileira no outbox)
                                                                                              │
                                                                   ┌──────────────────────────┴───────────────────────────┐
                                                                   ▼ online                                             ▼ offline
                                                          POST /api/inspections                                  fica na fila;
                                                          status SUBMITTED                                      prévia local exibida
                                                                   │                                                "aguardando rede"
                                                                   ▼
                                                        PROCESSING (pipeline Gemini) ──► PENDING_REVIEW ──► APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED
```

O **estado que o operador vê** por status da inspeção (copies §3.3). A **prévia local** aparece imediatamente após o submit (passo 4), com o aviso de que o score final é calculado no backend.

---

### 2.1 Passo 1 — Identidade do equipamento + modo + GPS

**Objetivo.** Identificar o ativo, o modo de operação e a localização. Tudo isso vira evidência bruta.

**Campos.**
| Campo | Contrato | Regra |
|---|---|---|
| Equipamento | `equipmentId` | select com busca (`GET /api/equipment`, cacheado em `catalog_cache`); se vazio, botão "Cadastrar equipamento" (`POST /api/equipment` — só se o usuário for membership `OWNER/ADMIN` do banco) |
| Modo de operação | `operationMode` | **`CAMPO`** | **`TRANSPORTE`** — toggle grande (ícones: colheita × caminhão), default do equipamento (`operation_mode_default`), editável |
| GPS | `gps {lat,lng,accuracyM}` | captura via API de geolocalização; mostra precisão (`accuracyM`) e um mapa/leitura simples; **obrigatório**, mas com degradação honesta (abaixo) |
| Ocorrência | `occurredAt` | **timestamp local do device ao concluir o wizard** (C4) — **não** é capturado aqui; é fixado no momento do submit do passo 4. A UI não pede data/hora ao operador. |
| (rascunho) | `clientRequestId` | uuidv7 gerado aqui, imutável até o submit |

**Validação.**
- `equipmentId` e `farmId` obrigatórios (a farm é derivada do equipamento selecionado — ver nota de open question sobre seleção de farm).
- `operationMode` sempre preenchido (default).
- GPS: se a precisão (`accuracyM`) for > ~100m, avisar "Localização imprecisa — a vistoria pode passar por revisão manual". Se **sem sinal de GPS**, permitir continuar com aviso explícito: "Sem sinal de GPS. A vistoria seguirá para revisão de um especialista." (nunca bloquear trabalho de campo; a consequência de anti-fraude é `PENDING_REVIEW`).

**Comportamento offline.**
- Lista de equipamentos/farms vem do cache local (`catalog_cache`); sem cache, bloqueia a seleção com "Conecte-se uma vez para baixar sua frota".
- Criação de equipamento exige rede (`POST /api/equipment`); se offline, oferece "salvar para depois" e volta ao passo 1.

**LGPD.**
- Primeira vez: solicita permissão de localização com linguagem simples ("Usamos sua localização para atestar onde a vistoria foi feita. Ninguém vê sua casa.").
- O consentimento LGPD global (passo 4) também cobre o uso de geolocalização.

**API.** `GET /api/equipment` (filtro `q`, `farmId`), `POST /api/equipment` (membership OWNER/ADMIN), `GET /api/farms`.

---

### 2.2 Passo 2 — Checklist binário

**Objetivo.** Declaração do operador sobre conformidade operacional. Todo item do catálogo pertence ao eixo **`OPERATIONAL_COMPLIANCE`** (C6) — **nunca** vira `PHYSICAL_CONDITION`/`CONTEXT` (esses eixos têm outras fontes: visão e ambiente).

**Itens (seed canônico — C6).**

| item_code | Rótulo UX | `is_critical_failure` | Ação se "não passou" |
|---|---|---|---|
| `MAINTENANCE_UP_TO_DATE` | "Manutenção em dia" | **sim** | destaque crítico + chip "Falha crítica" |
| `TRAINED_OPERATOR` | "Operador treinado" | não | — |
| `PROPER_STORAGE` | "Armazenamento adequado" | não | — |
| `NO_VISIBLE_LEAK` | "Sem vazamento visível" | **sim** | destaque crítico + chip "Falha crítica" |
| `PPE_PRESENT` | "EPI presente" | não | — |
| `CLEAR_AREA` | "Área limpa / desobstruída" | não | — |
| `SECURE_LASHING` | "Amarração segura" | **sim** | destaque crítico + chip "Falha crítica" |
| `DOCS_OK` | "Documentação em ordem" | não | — |

**UI.**
- Cada item é um **card de toque grande** (≥48px) com: ícone, rótulo curto e um controle binário **Sim/Não** explícito (não é um checkbox mudo). Cor de confirmação verde (Sim) e vermelho/accent (Não).
- Itens críticos mostram um micro-copy sob o rótulo: "Falha aqui exige revisão de um especialista."
- Ao marcar **qualquer item crítico como "Não"**, aparece um banner inline fixo no rodapé: "Você marcou uma falha crítica. Esta vistoria passará por revisão de um especialista da Sompo." (espelha o gate C7: `criticalFailuresCount ≥ 1` → `PENDING_REVIEW`).

**Validação.**
- Todos os 8 itens precisam de resposta antes de avançar. Itens sem resposta ficam com contorno accent ("Responda para continuar").
- Nenhuma validação de "score" aqui — o frontend não calcula peso nem nota (ADR-0001). Apenas conta falhas críticas para a **prévia local** (indicativa) e para a mensagem de revisão.

**Comportamento offline.** O catálogo de itens é cacheado (`catalog_cache`) e renderizado offline. As respostas são gravadas no `draft` do IndexedDB a cada toque (autosave).

**API.** Nenhuma chamada aqui. O payload final leva `checklist: [{itemCode, passed}]` no `POST /api/inspections`.

---

### 2.3 Passo 3 — 3 fotos (slots canônicos C3)

**Objetivo.** Capturar as 3 evidências visuais que alimentam o Gemini e o anti-fraude.

| Slot | Rótulo UX | Orientação de captura |
|---|---|---|
| `FRONT_VIEW` | "Foto frontal" | máquina inteira, de frente, iluminação boa |
| `LATERAL_VIEW` | "Foto lateral" | máquina inteira, de lado (substitui `CONDITION_DETAIL`) |
| `SERIAL_PLATE` | "Placa do serial" | close legível da plaqueta com número de série |

**Regras de captura (anti-fraude nível 1).**
- Captura **obrigatoriamente in-app** via `getUserMedia`/`<input capture>` — **sem galeria** (binding de câmera, não importação).
- Após capturar, o device aplica, **antes de qualquer upload**:
  1. **Strip de EXIF** (remove metadados de localização/modelo de câmera/etc.).
  2. Compressão para JPEG/WebP dentro do tamanho aceito (`sizeBytes ≤ 20 MB`; allowlist `image/jpeg|image/webp|image/png|image/heic`).
  3. Cálculo de `sha256` local (hex 64) e `sizeBytes` — enviados no `confirm`.
- Controles por slot: **rever** (thumbnail grande), **refazer** (descarta), **"Usar esta foto"**.
- Qualidade mínima local (heurística): se a imagem estiver escura/borrada/desproporcional, avisar "Foto de baixa qualidade — refaça para evitar revisão manual". (A qualidade também é avaliada pelo servidor/Gemini → `evidence_flags.PHOTO_QUALITY_POOR_*`.)

**Sidecar (vai no `confirm`, por slot).** `{ appId, userId, deviceId, gps {lat,lng,accuracyM}, timestamp, serial }` — `serial` = número de série do equipamento do passo 1; `timestamp` = momento da captura no device; `gps` = posição do device na captura. O frontend **não inventa** campos: usa exatamente o `Sidecar` do contrato.

**Sincronização por slot.**
- Online: ao confirmar a foto, roda `SIGN_UPLOAD → UPLOAD_PUT → CONFIRM` em background (o operador já pode capturar a próxima).
- Offline: foto fica com badge "Pendente (offline)" e entra na fila.
- Estado local por slot: `CAPTURED → SIGNED → UPLOADED → CONFIRMED` + `FAILED`/`NEEDS_REVIEW` (mapeado do `EvidenceStatus` do servidor: `QUEUED → ANALYZING → DONE · FAILED · NEEDS_REVIEW`). Badge reflete o **estado do servidor** quando conhecido (polling `GET /api/evidence/:id`), senão o estado local.

**Validação.**
- Os 3 slots precisam estar `CONFIRMED` para avançar. Slot `FAILED` mostra retry; slot `NEEDS_REVIEW` (ex.: serial ilegível, `SERIAL_ILLEGIBLE`, foto duplicada por phash) mostra "Foto em análise pela Sompo" e **impede o submit** até resolução — espelha a regra de que evidência não-`DONE` → a inspeção não é submetida (ou fica `PENDING_REVIEW` até re-upload).

**API.** `POST /api/evidence/sign-upload` (201 → `uploadId`, `presignedUrl` ~5 min, `s3Key`, `headers`), PUT direto no S3, `POST /api/evidence/confirm` (200 → `evidenceId`, `status`), `GET /api/evidence/:id`, `GET /api/evidence/:id/signed-url`.

---

### 2.4 Passo 4 — Contexto + revisão offline + consentimento

**Objetivo.** Fechar o contexto operacional, revisar tudo e dar o consentimento LGPD antes de enfileirar o envio.

**Bloco A — Contexto (resumo, não coleta nova).**
- Reafirma o que será registrado como evidência bruta:
  - Equipamento (marca/modelo), farm, `operationMode` (Campo/Transporte), `occurredAt` (data/hora locais de conclusão do wizard — C4).
  - GPS (lat/lng/accuracy) com mapa estático opcional.
  - Nota honesta: clima/telemetria são **normalizados no servidor** (`context_json`) — o frontend não coleta clima (fora da v1, ver contracts §7.7).

**Bloco B — Revisão offline (tudo em uma tela).**
- Lista compacta e editável dos dados capturados: equipamento, modo, GPS, os 8 itens do checklist (resumo Sim/Não, com destaque para falhas críticas), as 3 fotos (thumbnails). Cada bloco tem ação "Editar" que leva de volta ao passo correspondente (rascunho preservado).

**Bloco C — Consentimento LGPD.**
- Texto curto, linguagem simples, **opt-in explícito** (botão de aceite destacado, não pré-marcado):
  - "Autorizo a Sompo a processar as fotos, o checklist, a localização e os dados deste equipamento para avaliação de risco e emissão do Selo (CPC)."
  - Base legal informada: **legítimo interesse + consentimento do titular na emissão do Selo** (contracts §7.1).
  - Links para política de privacidade e LGPD.
- **Não é possível prosseguir sem o aceite.** O aceite fica registrado (ver §10 — mecanismo de persistência em aberto; recomendação: registrar no `audit_log`, ex.: action `LGPD_CONSENT`, e versionar o texto do consentimento localmente).
- Aviso de minimização: "Removemos os metadados das fotos antes do envio. Fotos e dados são usados apenas para a vistoria."

**Bloco D — Submeter.**
- Botão primário **"Concluir vistoria"** (accent).
- Ao tocar: fixa `occurredAt` (now local), monta o payload `POST /api/inspections` e enfileira no `outbox`.

**Payload de submit (somente evidência bruta — campos proibidos NUNCA enviados).**
```jsonc
{
  "clientRequestId": "uuidv7",
  "equipmentId": "uuid",
  "farmId": "uuid",
  "operationMode": "CAMPO",                // CAMPO | TRANSPORTE
  "occurredAt": "2026-08-18T09:30:00-03:00", // C4: local do device
  "gps": { "lat": -23.5, "lng": -46.6, "accuracyM": 8 },
  "checklist": [ { "itemCode": "MAINTENANCE_UP_TO_DATE", "passed": true }, /* … */ ],
  "evidenceAssetIds": ["uuid","uuid","uuid"]  // 3 slots CONFIRMED (DONE no servidor)
}
```
> A UI **nunca** anexa `riskScore`, `classification`, `axis`, `divergence`, `evidenceFlags`, `aiConfidence`, `needsHumanReview`, `recommendation`, `score`, `verdict` (em snake_case ou camelCase). Se o servidor devolver 400 `VALIDATION_ERROR` nomeando um campo proibido, é bug de contrato — ver §10.

**Pós-submit — confirmação e prévia local.**
- Tela de confirmação com: "Vistoria registrada!" + estado de sincronização.
- **Prévia local do score de vistoria** (indicativa, **não é o veredito**): indicador qualitativo calculado **apenas no device** a partir de fatos locais (nº de falhas críticas, completude de fotos, modo). Exemplo de copy: "Prévia local: risco **Alto** (2 falhas críticas). O score final é calculado pela IA da Sompo quando houver conexão e pode ser diferente."
- A prévia **nunca** é enviada ao backend e **nunca** é exibida como se fosse o score de vistoria.
- Se online e o `POST /api/inspections` responder `SUBMITTED`/`201`, a tela mostra "Em análise pela Sompo…" e direciona para o histórico.
- Se offline, mostra "Vistoria salva no aparelho. Enviaremos automaticamente quando houver conexão." e a fila assume.

---

## 3. Mapa tela ↔ API e fluxo de status

### 3.1 Ações do wizard → rotas

| Ação UX (wizard) | Rota | Payload / header | Resposta relevante |
|---|---|---|---|
| Listar equipamentos (Passo 1) | `GET /api/equipment` | `?farmId&q&status&sort`, auth JWT | `Page<Equipment>` |
| Cadastrar equipamento (Passo 1, OWNER/ADMIN) | `POST /api/equipment` | `{make,model,serial_number,fabrication_year,total_operating_hours,operation_mode_default,current_farm_id}` | 201 · 409 serial duplicado |
| Listar farms (Passo 1) | `GET /api/farms` | — | `Page<Farm>` |
| Pedir upload de foto (Passo 3, por slot) | `POST /api/evidence/sign-upload` | `{slot, contentType, sizeBytes, inspectionId:null}` + `Idempotency-Key` | 201 `{uploadId, presignedUrl, expiresInSeconds:300, headers}` |
| Enviar bytes (Passo 3, por slot) | `PUT <presignedUrl>` | bytes da imagem (direto no S3) | 200 |
| Confirmar evidência (Passo 3, por slot) | `POST /api/evidence/confirm` | `{uploadId, slot, sha256, sizeBytes, sidecar}` | 200 `{evidenceId, status:QUEUED}` |
| Consultar status da evidência (Passo 3/4) | `GET /api/evidence/:id` · `GET /api/evidence/:id/signed-url` | auth | `EvidenceAsset` · URL de visualização |
| **Submeter vistoria (Passo 4)** | `POST /api/inspections` | body §2.4 + header `Idempotency-Key` = `clientRequestId` | **201 `{id, status:SUBMITTED, clientRequestId, occurredAt, submittedAt}`** · **200 idempotente** · 400 campo de IA · 409 `STATE_CONFLICT` · 422 `EVIDENCE_NOT_READY` |

> **Transição DRAFT → SUBMITTED.** Ocorre **no servidor** dentro do `POST /api/inspections`: o backend insere a inspeção em `DRAFT` e transiciona para `SUBMITTED` no mesmo handler, depois enfileira o pipeline (BullMQ). O frontend só observa o resultado: resposta 201 com `status: SUBMITTED`. Se o cliente receber erro transitório após o servidor ter processado (timeout), o retry com o mesmo `clientRequestId` devolve **200** com a inspeção existente — sem duplicar.

### 3.2 Fluxo de status do backend → o que o operador vê

| Status da inspeção | Copy na UI (operador) | Badge/ícone | Ação permitida |
|---|---|---|---|
| `DRAFT` | (não exposto; só no servidor) | — | — |
| `SUBMITTED` | "Enviada — aguardando análise" | neutro/cinza | ver detalhe |
| `PROCESSING` | "Em análise — a IA da Sompo está avaliando fotos e checklist" | spinner | ver detalhe; pode fechar o app |
| `PENDING_REVIEW` | "Aguardando revisão de um especialista Sompo" | amarelo/alerta | ver detalhe; **não pode** alterar |
| `APPROVED_SEAL` | "Aprovada — Selo emitido" | **verde** | ver dossiê/QR |
| `REJECTED` | "Vistoria não aprovada — veja o motivo" | vermelho | ver motivo; nova vistoria |
| `RE_INSPECTION_REQUESTED` | "Especialista pediu nova vistoria" | vermelho/âmbar | botão "Fazer nova vistoria" (novo `clientRequestId`) |
| `FAILED_UPLOAD` | "Falha no envio — tente novamente" | vermelho | retry manual |
| `PROCESSING_FAILED` | "Não foi possível analisar — suporte Sompo avisado" | vermelho | abrir chamado |
| `SUPERSEDED` | "Substituída por vistoria mais recente" | neutro | ver detalhe (histórico) |

**O que o usuário vê enquanto `PROCESSING`.** Não há trabalho síncrono pesado: `POST /api/inspections` só enfileira. A UI mostra a inspeção no histórico/detalhe com badge de processamento e copy honesta: *"A análise pode levar alguns minutos. Você pode fechar o app — avisaremos quando o resultado sair."* O detalhe faz polling leve de `GET /api/inspections/:id` (e `GET /api/evidence/:id` para o status das fotos). Push/websocket são pós-v1.

**Gate para `PENDING_REVIEW` (C7)** — o frontend não decide, mas **comunica** quando o detalhe da inspeção exibir:
- `criticalFailuresCount ≥ 1` (falha crítica declarada no checklist);
- `divergence[]` não-vazio (conflito checklist × visão);
- `riskScore ≥ 70` (classificação `ALTO`/`CRITICO`);
- sinal de anti-fraude (serial não autêntico · phash duplicado · GPS do sidecar diverge do declarado);
- `ai_confidence < 0,60` (`needs_human_review=true`).

Qualquer um desses → o detalhe exibe o bloco "Por que está em revisão?" listando os motivos presentes.

---

## 4. Telas RURAL_USER

### 4.1 Dashboard — frota, perfis e selos

**Fonte de dados.** `GET /api/equipment` (com resumo do perfil), `GET /api/equipment/:id/profile` sob demanda.

**Layout (mobile-first).**
- **Header** com marca, indicador de sincronização (online/offline + contador da fila, ex.: "3 vistorias aguardando envio"), avatar/role.
- **Botão primário fixo** "Nova vistoria" (inicia o wizard).
- **Lista da frota** (cards de equipamento). Cada card:
  - Marca/modelo, ano e horas (`make`, `model`, `fabrication_year`, `total_operating_hours`);
  - **Badge de status do equipamento**: `NEEDS_INITIAL_INSPECTION` ("Aguardando 1ª vistoria") · `PENDING_REVIEW` · `APPROVED_SEAL` · `REJECTED` · `RE_INSPECTION_REQUESTED` · `SEAL_EXPIRED` ("Selo vencido — re-inspecionar");
  - Resumo do **perfil do equipamento**: `assetScore` (0–100), `assetClassification` (rótulo acentuado), `trend` (seta: ↑ Melhorando · ↓ Piorando · → Estável · — Insuficiente);
  - **Selo**: `currentSeal.status` (`ACTIVE` → selo verde + validade `validUntil`; `EXPIRED`/`REVOKED`/`NONE` → sem selo).
- **Filtros**: por farm, status, busca (`q` = marca/modelo/série — série só para o próprio dono; nunca no dossiê público).

**Filtro de fila:** um card/tile destacado "Vistorias locais" mostra itens do outbox (pendentes de envio) com retry manual.

**Navegação.** Tap no card → perfil do equipamento (§4.3). Tap em "Nova vistoria" → wizard (§2).

### 4.2 Histórico de vistorias

**Fonte de dados.** `GET /api/inspections` (própria, filtros `status`, `equipmentId`, `from`/`to`, paginação) + `GET /api/inspections/:id` no detalhe.

**Layout.**
- Lista cronológica (por `occurredAt` desc) de vistorias do operador.
- Cada item: data/hora (`occurredAt`), equipamento (marca/modelo), `operationMode`, badge de **status da inspeção** (tabela §3.2) e, quando disponível, `classification` do score de vistoria (formato B) + `riskScore`.
- Itens locais **ainda não sincronizados** aparecem com badge "Local (não enviado)" e podem ser reenviados/removidos.

**Detalhe da vistoria (`GET /api/inspections/:id`).**
- Evidências (3 fotos via `GET /api/evidence/:id/signed-url`), checklist completo, contexto (modo, GPS, `occurredAt`).
- **Resultado (formato B)** quando disponível: `riskScore` (gauge), `classification` (badge), `axis {physical_condition, operational_compliance, context}` com `verdict` + `observations`, `divergence[]`, `evidence_flags[]`, `recommendation`, `ai_confidence`.
  - RURAL_USER vê o formato B estruturado + observações — **não** vê `raw_response` (texto bruto do Gemini é só SOMPO_REVIEWER/DATA_ADMIN_DEMO).
- Bloco "Por que está em revisão?" quando `PENDING_REVIEW` (§3.2).
- CTA contextual: se `RE_INSPECTION_REQUESTED` → "Fazer nova vistoria"; se `REJECTED` → "Ver motivo".

### 4.3 Perfil do equipamento

**Fonte de dados.** `GET /api/equipment/:id/profile` (contrato canônico C1) + `GET /api/equipment/:id/inspections` (linha do tempo).

**Layout.**
- **Topo**: marca/modelo, ano, horas; badge de status do equipamento; selo vigente (`currentSeal.status` + `validUntil` + ação "Ver dossiê/QR" se `ACTIVE`).
- **Card do veredito do ativo**:
  - `assetScore` (gauge 0–100) + `assetClassification` (badge BAIXO/MODERADO/ALTO/CRITICO);
  - `trend` com `trendBasis` (ex.: "3 pontos (2025-11, 2026-03, 2026-08)");
  - **Selo / elegibilidade**: `seal.eligible` + `seal.reason` + `seal.blockingFlags` — copy honesta: "Este equipamento **não está elegível** para o Selo agora: divergência recorrente entre checklist e fotos."; se elegível e sem selo ativo: "Elegível para o Selo — a emissão depende de revisão de um especialista." (D1: v1 exige humano).
  - `recommendation` (pt-BR, do perfil).
  - `needsHumanReview` / `awaitingReview` → aviso "Perfil aguardando revisão humana".
- **Eixos** (`axisSummary`): três blocos (`physical_condition`, `operational_compliance`, `context`) com `trend` e `observations`.
- **Conformidade** (`compliance`): `consistent` + eixos consistentes/inconsistentes + observações.
- **Histórico** (`historyFlags[]`): lista de flags com `severity` (INFO/WARNING/CRITICAL), `detail`, `blocking`.
- **Janela do perfil** (`window`): `includedCount`, `minAt`, `maxAt`, `pendingReviewCount` — rodapé explicando "Perfil calculado com base nas últimas N vistorias de X a Y".
- **Linha do tempo de vistorias** (mini-gráfico `assetScore`/`riskScore` ao longo do tempo) a partir de `GET /api/equipment/:id/inspections` — visualização de tendência (sparkline), sem novo campo de contrato.
- Metadados de auditoria (opcional, expandível): `aiConfidence`, `generatedAt`, `model`/`modelVersion`.

---

## 5. Tela SOMPO_REVIEWER

### 5.1 Fila de revisão (portfólio)

**Fonte de dados.** `GET /api/reviewer/portfolio` (ranqueado por risco desc) + `POST /api/reviewer/assignments` (DATA_ADMIN_DEMO/SOMPO_ADMIN) para atribuição.

**Layout.**
- Header com role `SOMPO_REVIEWER` e stats do portfólio: `{ total, pendingReview, activeSeals, alerts }`.
- **Filtros**: `farmId`, `riskRange`, `operationMode`, `q`.
- **Lista de itens pendentes**, cada um com:
  - Equipamento (marca/modelo — **sem nome de operador/dono**: revisor nunca vê quem vistoriou);
  - `riskScore` + `classification` (quando já analisado);
  - **Motivos que trouxeram à revisão** (badges derivados de C7): "Divergência checklist × visão" (`divergence[]` não-vazio) · "Confiança baixa" (`ai_confidence < 0,60`) · "Risco alto" (`riskScore ≥ 70`) · "Falha crítica" (`criticalFailuresCount ≥ 1`) · "Sinal anti-fraude" (serial/GPS/phash);
  - Sinal de evidência `NEEDS_REVIEW` (foto com `SERIAL_ILLEGIBLE`, `OBSTRUCTION`, duplicada por phash, GPS divergente).

### 5.2 Detalhe da revisão

**Fontes de dados.** `GET /api/inspections/:id` (inspeção completa + **`raw_response`** do Gemini — exclusivo revisor/admin), `GET /api/evidence/:id/signed-url` (fotos).

**Layout.**
- **Fotos**: as 3 evidências lado a lado, com zoom e visualização via signed URL. Qualquer `evidence_flags` de qualidade é destacada (`PHOTO_QUALITY_POOR_FRONT/_LATERAL/_SERIAL`, `PHOTO_MISSING`, `SERIAL_ILLEGIBLE`, `OBSTRUCTION`).
- **Checklist declarado**: lista item a item (Sim/Não), com falhas críticas destacadas.
- **Formato B estruturado**: `riskScore`, `classification`, `axis` (3 eixos com `verdict`/`factors`/`observations`), `divergence[]`, `evidence_flags[]`, `ai_confidence`, `recommendation`.
- **`raw_response`** (collapse "Ver resposta bruta do Gemini") — para auditoria.
- **Sinais anti-fraude**: `needs_human_review`, flags de phash/serial/GPS quando presentes.

### 5.3 Decisão

- Controles grandes, apenas 3 opções (enum do contrato):
  - **`APPROVED_SEAL`** → emite o Selo na mesma transação (`seals ACTIVE` + `qr_tokens` + `equipment.status`). Exige seleção de evidências revisadas (`evidenceReviewed`).
  - **`REJECTED`** → exige **`comments` obrigatório** (motivo auditável).
  - **`RE_INSPECTION_REQUESTED`** → exige **`comments` obrigatório**.
- Campo de motivo: rótulo UX "Motivo da decisão" — preenche o campo `comments` do contrato. É o **`override_reason`** exigido pelo D1/D3 (ver §10 sobre reconciliação de nomenclatura).
- Confirmação em modal (destrutiva para REJECTED/RE_INSPECTION_REQUESTED): "Tem certeza? A decisão é auditável e vinculada ao seu usuário."
- Resposta esperada 201 `ReviewerDecision {id, decision, reviewerId, decidedAt}`; **replay no-op** 200; 409 se já existir decisão diferente.

**Body:**
```jsonc
{
  "inspectionId": "uuid",
  "decision": "APPROVED_SEAL",        // APPROVED_SEAL | REJECTED | RE_INSPECTION_REQUESTED
  "comments": "…",                    // obrigatório em REJECTED / RE_INSPECTION_REQUESTED
  "evidenceReviewed": ["uuid","uuid","uuid"]
}
```

**Revogação de selo (revisor).** `POST /api/seals/:id/revoke` com `{ reason }` (motivo obrigatório) — gatilho de **fraude confirmada**. `revokedBy` vem do auth, nunca do body.

---

## 6. Tela DATA_ADMIN_DEMO (console técnico)

**Role** `DATA_ADMIN_DEMO` (v1 = `SOMPO_ADMIN`). Console técnico de operação e auditoria — **não é uma tela de negócio**.

### 6.1 Overview
- `GET /api/admin/overview`: cards com stats, health de workers/fila (BullMQ), métricas (filas, jobs em processamento, erros).
- Indicadores de saúde: fila vazia? jobs `FAILED`? retries pendentes?

### 6.2 Logs de auditoria
- `GET /api/admin/logs` (`audit_log` filtrado por `entityType`, `entityId`, `actorId`, `action`, paginado).
- Tabela com request_id, actor, ação, entidade, timestamp, e link para o detalhe da inspeção/evidência quando aplicável.

### 6.3 Re-processamento
- `POST /api/admin/evidence/:id/reprocess` — re-enfileira evidência `FAILED`. UI: lista de evidências `FAILED` com botão "Reprocessar".
- Botão destrutivo com confirmação e log da ação.

### 6.4 Revogação de selo (admin)
- `POST /api/seals/:id/revoke` (admin = escopo global) com `{ reason }` obrigatório — fraude confirmada ou falha crítica.

### 6.5 Bootstrap e reset
- `POST /api/admin/orgs` — bootstrap de org (FARM/SOMPO) + membership OWNER (fluxo de demo).
- `POST /api/admin/reset` — **somente `NODE_ENV !== 'production'`**; botão "Reset da sandbox" oculto/desabilitado em produção (regra do contrato; a UI deve esconder em produção).

---

## 7. Dossiê público via QR (Dossiê de Saúde)

> Página **pública**, sem conta, acessada por QR → `GET /api/public/dossiers/:token`. DTO **LGPD-filtrado (C13)** — expõe **somente** campos não quase-identificantes.

### 7.1 Contrato exposto (única fonte)

| Bloco | Campos exibidos |
|---|---|
| Equipamento | `make`, `model`, `fabrication_year`, `total_operating_hours` |
| Perfil | `assetScore`, `assetClassification`, `trend` |
| Selo | `seal.status`, `seal.validUntil`, `seal.reason` (enum) |
| Histórico (strip) | lista `inspections[] {date, operationMode, classification, sealDecision}` quando o backend expuser |

**NUNCA exibir (mesmo mascarado):** `serial_number`, cidade/região, GPS, nome de operador/dono, fotos com identificação, `raw_response`, RBAC.

### 7.2 Layout

- **Header**: marca Sompo + Selo (CPC). Sem navegação de app; página isolada.
- **Card do equipamento**: marca/modelo, ano de fabricação, horas de operação.
- **Card do perfil**: `assetScore` (gauge), `assetClassification` (badge: BAIXO/MODERADO/ALTO/CRITICO), `trend` (↑/↓/→/— com rótulo pt-BR).
- **Card do selo**:
  - `status` (`ACTIVE` → verde "Selo ativo"; `EXPIRED`/`SUPERSEDED`/`REVOKED`/`DRAFT` → cinza/vermelho);
  - `validUntil` formatado ("Válido até 18/08/2027");
  - **`reason` (enum estruturado, com rótulo pt-BR, nunca texto livre):**
    | Enum | Rótulo UX |
    |---|---|
    | `ELIGIBLE` | "Elegível" |
    | `INSUFFICIENT_HISTORY` | "Histórico insuficiente" |
    | `DIVERGENCE_RECURRENT` | "Divergência recorrente" |
    | `REJECTED_RECENT` | "Rejeição recente" |
    | `CRITICAL_FAILURE_RECENT` | "Falha crítica recente" |
    | `FRAUD_CONFIRMED` | "Irregularidade confirmada" |
    | `SEAL_REVOKED` | "Selo revogado" |
    | `PENDING_REVIEW` | "Em revisão" |
- **Footer legal**: "Documento gerado pela Sompo. Verifique a assinatura digital do selo." (link `GET /api/public-key`, JWKS Ed25519 — não-repúdio).
- **Estado vazio/erro**: token inexistente/revogado → **404 genérico** com copy neutra "Documento não encontrado." (não confirma existência). Rate limit `RATE_LIMITED` com `Retry-After`.
- Headers: `Cache-Control: no-store` · `X-Robots-Tag: noindex,nofollow` (back-end; a UI não precisa fazer nada além de respeitar).

---

## 8. LGPD e privacidade (checklist de implementação do F3)

1. **Consentimento explícito no wizard** (Passo 4, Bloco C), opt-in não pré-marcado, com registro auditável (recomendação: `audit_log`, action `LGPD_CONSENT` — §10).
2. **Strip de EXIF no device** antes de qualquer upload; sidecar separado (`gps`, `timestamp`, `serial`) via `confirm` — nunca em EXIF.
3. **Fotos nunca em JSON**: só presigned PUT direto ao S3; visualização via signed URL.
4. **Dossiê público mínimo** (§7): só campos não quase-identificantes; `seal.reason` enum, sem comentário livre.
5. **Minimização**: o frontend coleta só o que o contrato pede (`equipmentId`, `farmId`, `operationMode`, `gps`, `checklist`, fotos). Sem telemetria/clima (normalizados no servidor).
6. **Geolocalização**: pedido de permissão com linguagem simples e justificativa; nunca enviada fora do payload/sidecar contratuais.
7. **Retenção local**: rascunhos e fila no IndexedDB com capacidade de limpeza ("Descartar rascunho") e política de expiração a definir (§10).

---

## 9. Navegação e RBAC (resumo)

| Role | Superfície principal | Rotas acessíveis |
|---|---|---|
| `RURAL_USER` | Dashboard (§4.1) · Wizard (§2) · Histórico (§4.2) · Perfil (§4.3) · Administrar (farms/equipment) se membership `OWNER/ADMIN` | evidence, inspections, equipment, farms (POST com membership) |
| `SOMPO_REVIEWER` | Fila de revisão (§5) · Detalhe da inspeção (com `raw_response`) · Decisão · Revogação | portfolio, decisions, inspections/:id, evidence, equipment, seals/revoke |
| `DATA_ADMIN_DEMO` | Console técnico (§6) | admin/*, seals/revoke, reviewer/assignments |

- Auth via Clerk (`useAuth().getToken()` no momento da chamada; **nunca** persistir JWT). CORS/headers são do backend.
- 401 → login; 403 `ROLE_FORBIDDEN` → tela "Sem permissão para esta área"; 403 `SCOPE_FORBIDDEN` → tela "Item fora do seu acesso"; revisor sem assignment vê portfólio vazio (200), nunca 403.
- Envelope de erro padrão (`error.code`, `error.message` pt-BR, `requestId`) → toast/snackbar com a mensagem + opção de "copiar código de erro" para suporte.

---

## 10. Perguntas em aberto para o dono

1. **Fórmula da prévia local do score (Passo 4).** A prévia local é indicativa e local-only, mas **quem define a heurística** (ex.: nº de falhas críticas × completude)? Não é campo de contrato — precisa de decisão de produto para não conflitar com o veredito do backend. (O pivô ADR-0002/0003 já afirma que a prévia não decide nada.)
2. **Persistência do consentimento LGPD.** Não existe campo de consentimento em `CreateInspectionRequest`. Onde registrar o aceite? Recomendação: `audit_log` com `action='LGPD_CONSENT'` + `consent_version` — precisa de aval do backend.
3. **Retry de `sign-upload`.** A idempotência do `confirm` e do `POST /api/inspections` está clara (`uploadId`/`clientRequestId`), mas o retry do `sign-upload` ("uploadId gerado no servidor (reusado em retry)") precisa de definição: o cliente deve mandar `Idempotency-Key` = uuid pré-gerado no device, ou re-chamar e receber o mesmo `uploadId`? (Impacta a fila do F3.)
4. **Seleção de farm.** `POST /api/inspections` exige `farmId`, mas o wizard seleciona equipamento. A farm deve ser derivada do equipamento (`current_farm_id`) ou há um seletor explícito de farm no Passo 1?
5. **`override_reason` × `comments`.** D1/D3 fala em `override_reason`; o contrato da API usa `comments` (obrigatório em `REJECTED`/`RE_INSPECTION_REQUESTED`). São o mesmo campo? Manter nome único para evitar drift de contrato.
6. **Mecanismo de notificação pós-PROCESSING.** Sem push na v1: o operador descobre o resultado por polling no histórico. Aceitar? Ou priorizar notificação local (badge) quando o app reabre?
7. **Evidência `NEEDS_REVIEW` com inspeção já submetida.** Se 1 das 3 fotos fica `FAILED`/`NEEDS_REVIEW` após o submit (gap do dono no defog §1.4), o que o operador vê? Precisa de re-upload no app ou só notificação de que a inspeção fica `PENDING_REVIEW`?
8. **Retenção/local privacy.** Política de expiração do rascunho/fila local no IndexedDB (ex.: limpar após N dias) e confirmação de exclusão — decisão de produto.
9. **SealStatus `DRAFT`.** `SealStatus` inclui `DRAFT`; no dossiê, selo `DRAFT` não deveria aparecer como "válido". Confirmar copy/tratamento para `DRAFT` e `SUPERSEDED` na página pública.
10. **`GET /api/equipment` na tela de frota** retorna `status` do equipamento — confirmar se o dashboard usa o `status` do equipamento ou deriva de `currentSeal` + inspeções mais recentes para os selos (evitar duas fontes de verdade visuais).
