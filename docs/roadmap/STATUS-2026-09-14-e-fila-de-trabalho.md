# Sompo Field Risk — status 14/09/2026, mapa contra as slices e fila de trabalho

> Documento de retomada. Diz onde o produto está de verdade, o que foi provado hoje e o que
> fazer em seguida, na ordem. Escrito a partir do código e do runtime, não de planos antigos.

## 1. TL;DR

- **Demo pública no ar:** http://98.93.129.230/ — EC2 + S3 real + Oracle + worker de evidências.
- **E2E de foto provado sem digitar senha:** sign-upload → PUT direto no S3 → confirm → DONE → signed-url.
- **Código pushado:** 3 commits na branch `feat/roadmap-s0-e-d5-fix`, PR **#38** (MERGEABLE) e **CI verde**
  (front typecheck/lint/build + server typecheck + 293 testes).
- **O que dói agora:** o elo do Selo (QR → Dossiê) funciona, mas tem 3 furos que impedem a revenda de
  usá-lo de verdade — token irrecuperável, QR ausente no dossiê público e nenhuma impressão.

## 2. Mapa contra as slices da SPEC #1 (issues do GitHub)

Fonte: `SPEC #1` + issues S01–S16 + milestones M0–M4.

| Milestone | Slice | Entrega | Status hoje | O que falta |
|---|---|---|---|---|
| M0 | S01–S04 | scaffold, data model, OpenAPI+auth, Clerk | **fechadas** | — |
| M1 | S05 | wizard mobile-first offline | **fechada** | — |
| M1 | **S06** (#7) | upload S3 assíncrono + fila | **implementado e validado em AWS real hoje** | issue pode fechar; falta o worker de produção (BullMQ/Redis) |
| M1 | S07 (#8) | anti-fraude em camadas | **parcial** | phash real, hash chain verificada e divergência checklist x visão prontos; falta C2PA e a camada de telemetria |
| M2 | S08, S09 | pipeline Gemini + motor (rubrica/guardião) | **fechadas** | — |
| M2 | S10 (#11) | enriquecimento clima/geo | **clima e geo prontos no eixo de contexto** (verificado) | falta o veto geo/hídrico (ticket `geo-hidrico-contexto-veto`) |
| M3 | S11, S13 | dashboard + perfil do equipamento, fila de revisão humana | **fechadas** | — |
| M3 | **S12** (#13) | Selo + QR + Dossiê de Saúde | **parcial** | dossiê D0–D6 e assinatura Ed25519 ativos; faltam re-emissão do token, QR no dossiê público, impressão e superfície do produtor |
| M4 | **S14** (#15) | provisionamento AWS | **demo rodando** | produção pede domínio + TLS + CloudFront (hoje presigned S3 direto) |
| M4 | S15 (#16) | CI/CD + LGPD + monitoramento | **CI de qualidade pronto** | deploy automático, retenção/consentimento LGPD e observabilidade |
| — | #21 | job de expiração do selo + aviso 30/60d | **concluído e verificado** (S2/S2b) | issue pode fechar |

Backlog do dono já mapeado e ainda aberto: #18 (pendências pós-shell), #19 (analytics de decisão),
#20 (fixture rica com imagens), e os épicos de operação de campo #23–#29.

## 3. O ciclo do Selo hoje, linha por linha

O caminho existe e está no ar. A leitura abaixo é do código atual.

1. **Decisão do revisor** → `POST` de decisão em `server/src/routes/reviewer.ts`. Quando a decisão é
   `APPROVED_SEAL`, chama `store.issueSeal(tx, ...)` **na mesma transação**.
2. **Emissão** (`server/src/lib/oracle-app-store.ts`): grava `FR_SEALS` (`ACTIVE`,
   `VALID_UNTIL = ocorrido em + 12 meses`), insere `FR_QR_TOKENS` e atualiza o espelho
   `FR_EQUIPMENT` (`APPROVED_SEAL` + `CURRENT_SEAL_ID`).
3. **Token** = `randomBytes(32).toString('base64url')` (~43 chars). **Só o hash SHA-256 persiste**
   (comentário explícito no código). O token cru volta **uma única vez** na resposta (`sealToken`).
4. **Assinatura** (D5): `sealHash` + `SEAL_SIGNATURE` Ed25519 quando há chave no ambiente;
   `GET /api/public-key` serve a JWKS.
5. **UI do revisor** (`src/pages/Reviewer.tsx`): monta `publicDossierUrl(token)` = `/dossier/<token>`
   e mostra o QR (`src/components/dossier/qr-code.tsx`, `QRCodeSVG`).
6. **Público** (`GET /api/public/dossiers/:token`): resolve `hash(token)` → `FR_QR_TOKENS` → selo
   `ACTIVE` → dossiê LGPD-mínimo; foto só `LATERAL_VIEW`.
7. **Revogação** `POST /api/seals/:id/revoke` e **expiração** in-process com gate
   (`server/src/lib/seal-expiry.ts`) desativam o QR token e limpam o espelho.

### Os 3 furos (prioridade do dono)

| # | Furo | Evidência | Consequência |
|---|---|---|---|
| F1 | **Token irrecuperável** | o repositório guarda só `TOKEN_HASH`; o caminho idempotente (selo já ACTIVE) devolve `rawToken: ''` | se o revisor perder o link/QR, o selo continua ACTIVE mas ninguém consegue provar pela página pública |
| F2 | **QR só no revisor** | `DossierQrCode` aparece apenas em `src/pages/Reviewer.tsx` | quem abre o dossiê público não tem QR para compartilhar/reimprimir |
| F3 | **Sem impressão** | não existe `window.print` nem `@media print` no front | a revenda não consegue imprimir/anexar o selo em PDF |
| F4 | **Produtor não vê o próprio selo** | nenhuma página de RURAL_USER importa QR/dossiê | o produtor só descobre o selo pelo reviewer |

## 4. Fila recomendada (ordem de execução)

> **Atualização 2026-09-15:** S-A e S-B entregues (branch `feat/selo-fim-a-fim`, PR aberto).
> A1: `POST /api/seals/:id/reissue` (revisor/admin/produtor com escopo, rotação auditada, 404/409).
> A2: QR + copiar link no dossiê público. A3: impressão com `/dossier/:token?print=1` e cartão A4
> (`src/components/dossier/seal-card.tsx`). A4: cartão do selo no perfil do produtor com gerar QR,
> abrir, imprimir e copiar link. Evidência: 41 arquivos / 336 testes verdes + checagem viva 4/4
> (404, 409, rotação 200 e novo token abrindo o dossiê). B1: nav do console ancorada (Acessos,
> Auditoria, Organizações) entregue no PR #39.
>
> **C2 + C3 entregues (branch `feat/fila-evidencia-producao`, PR #41 empilhado):** falha da fila
> persiste FAILED + `ANALYSIS_FAILURE` após esgotar tentativas (migração v12 aplicada no dev),
> reprocessar devolve à fila de verdade (409/404 testados) e o overview mostra queued/failed reais.
> Evidência: 42 arquivos / 347 testes verdes + checagem viva 3/3. Falta o C1 (BullMQ/Redis) atrás
> da interface `JobQueue`, dependente de decisão de onde o Redis vai morar.
>
> **Perf de leituras e histórico do dossiê (2026-09-15, branch `feat/perf-e-historico`):** benchmark
> mostrou latências boas por endpoint (45 a 373ms) com o problema no fan-out do cliente: a frota com
> miniaturas disparava 49 requests. Agora `GET /api/farms` embute `hasGeofence`,
> `GET /api/equipment` embute `latestLateralEvidenceId`, e existem `POST /api/equipment/profiles` e
> `POST /api/evidence/signed-urls` em lote (1 a 50 ids). Frota completa com miniaturas: **3 requests
> em 613ms**. Pool Oracle com `poolMin 1`, `poolMax 10`, `queueTimeout 5s` e `callTimeout 12s`; rate
> limit configurável (`RATE_LIMIT_PER_MIN`, default 300) e log de requisições acima de 800ms.
> Dossiê público: histórico único com gráfico de evolução (sparkline compartilhado), heatmap estilo
> GitHub e timeline compacta. Evidência: 44 arquivos / 366 testes verdes + build limpo.

### S-A — Selo utilizável ponta a ponta (P0 do pedido)

| Slice | Entrega | Arquivos prováveis | Aceite |
|---|---|---|---|
| A1 | Re-emissão/rotação do QR: rota que gera **novo** token para um selo ACTIVE, revogando o anterior, com registro de auditoria | `server/src/routes/seals.ts`, `server/src/lib/oracle-app-store.ts`, `src/lib/api.ts` | revisor e produtor recuperam link/QR de um selo vigente sem perder o selo; token antigo morre |
| A2 | QR + "copiar link" no dossiê público | `src/pages/Dossier.tsx` | `/dossier/:token` mostra o QR apontando para a própria página |
| A3 | Impressão: `@media print` + botão "Imprimir / PDF" no dossiê e num **cartão do selo** (1 página A4) | `src/pages/Dossier.tsx`, novo `src/components/dossier/seal-card.tsx`, CSS | imprimir gera 1 página legível com QR, score, validade, assinatura (kid) e URL |
| A4 | Superfície do produtor: cartão do selo ativo no perfil do equipamento com QR + baixar/imprimir | `src/pages/EquipmentProfile.tsx` | produtor vê, abre e imprime o selo sem passar pelo revisor |

### S-B — Console sem item morto (1 arquivo, ganho imediato)

| Slice | Entrega | Aceite |
|---|---|---|
| B1 | As seções "Auditoria" e "Clientes" **já existem** em `src/pages/Admin.tsx`, mas a nav as marca `deferred: true` (`src/components/shell/nav-config.ts`) | ancorar `id` nas seções e remover `deferred` — dois itens de menu param de ficar desabilitados |

### S-C — Fila de evidências pronta para produção

| Slice | Entrega | Aceite |
|---|---|---|
| C1 | Trocar o worker in-process por BullMQ/Redis **atrás da interface `JobQueue`** já existente, mesmo gate `EVIDENCE_WORKER_ENABLED` | mesma suíte verde; profundidade da fila e DLQ observáveis |
| C2 | Estado `FAILED` de verdade: hoje falha do worker deixa a linha presa em `QUEUED`; o "reprocessar" do console força `DONE` | falha vira `FAILED` com motivo; botão reprocessa de fato |
| C3 | Observabilidade mínima: `requestId`, contagem por status, latência do confirm | log estruturado + endpoint de resumo no console |

### S-D — Higiene de verdade (fechar o que já está pronto)

Fechar as issues com evidência do código/runtime: **#21** (expiração de selo), **#7** (S06 validado em
AWS real) e **#11** (clima/geo no eixo de contexto). Registrar S14/S15 no tracker com o que está no ar.

### S-E — Próximos épicos do produto (wayfinder)

#24 contrato de operação/vistoria de abertura/horímetro · #25 escopo do operador de campo ·
#26 alertas + replay Oracle + clima · #27 cerca operacional + Leaflet + SIGEF ·
#28 previsibilidade da frota por papel · #29 estimativa de valor de mercado ·
#19 analytics de decisão · #20 fixture rica com imagens.

## 5. Páginas que faltam (inventário honesto)

Existem hoje 16 páginas + o dossiê público. O que **não** existe:

1. **Cartão/PDF do selo** (o pedido de impressão) — não há página nem CSS de impressão.
2. **Auditoria e Clientes alcançáveis pela nav** — as seções existem em Admin, a navegação está desligada (ver B1).
3. **Selos do produtor** — nenhuma superfície de RURAL_USER mostra QR/dossiê.
4. **Views de operação de campo** (#24/#25) — ainda são research/grilling, não têm página.

## 6. Regras de execução deste repo

- pt-BR em docs, PRs, issues e handoffs; Oracle-only (ADR-0005); fotos nunca no banco.
- Gate de qualidade antes de push: `bun run typecheck`, `bun run lint`, `bun run build` na raiz,
  `cd server && bun run typecheck && bun run test` (hoje: 37 arquivos / 293 testes).
- E2E autenticado **sem digitar senha**: sessão criada pela Clerk Backend API
  (`POST /v1/sessions` + `/tokens`), usada como Bearer e revogada no fim.

## 7. Retomar em um minuto

```bash
# local
bun install
bun run dev            # front em http://127.0.0.1:5177
bun run dev:server     # API em http://localhost:4000
cd server && bun run test

# demo publicada
curl -s http://98.93.129.230/api/health
curl -s http://98.93.129.230/api/health/oracle
```

- Deploy/EC2/S3: `docs/runbooks/deploy-aws-demo.md`, seção "Registro do deploy real" (receita + pegadinhas).
- Credenciais AWS: renovar no AWS Academy (Start Lab); o container pega o `LabRole` pelo IMDS.
