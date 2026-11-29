# Wayfinder — Sompo Field Risk (rebuild v1)

> Mapa de trabalho do rebuild do protótipo Sompo em produto real/portfolio. Tickets vivem em `tickets/` (design/pesquisa/grill — child issues). **Frontier** = tickets open, unblocked, unclaimed.
> **Build tracking** em GH `iskisraell/sompo-field-risk` (Spec Epic #1 + slices S01–S15, milestones M0–M4). Este mapa é a fonte do Spec; as GH issues rastreiam a execução.

> **Fila de trabalho atual:** [STATUS 14/09/2026 e fila de trabalho](../roadmap/STATUS-2026-09-14-e-fila-de-trabalho.md) — mapa contra as slices da SPEC #1, o ciclo do Selo/QR e a ordem do que vem agora.

### Estado atual (2026-09-15)

Trunk e `origin/main` em `a03166e`; branch `feat/onboarding-produtor-e-papeis` com o onboarding autosserviço (ADR-0006). Suite server verde: **328 testes em 40 arquivos**; typecheck do front limpo.

- **Onboarding autosserviço e papéis (ADR-0006, 15/09)**: `/onboarding` para fora do shell (introdução do produto → papel → fazenda com endereço e cerca → primeiro equipamento → loop de fazendas); backend com `GET /api/onboarding/status`, `POST /api/onboarding/bootstrap` (idempotente e serializado por lock), `POST /api/onboarding/role-requests` e fila `GET/POST /api/admin/role-requests` com escrita do claim no Clerk server-side. Migrações v9 (CNPJ nullable), v10 (`FR_ROLE_REQUESTS`) e v11 (EMAIL nullable) aplicadas no Oracle dev. Evidência: smoke E2E real 17/17 + revisão adversarial com 2 ALTOS corrigidos. Detalhe em [`docs/roadmap/ONBOARDING-2026-09-15.md`](../roadmap/ONBOARDING-2026-09-15.md).
- **Bug sistêmico corrigido no wrapper de transação**: `withOracleTransaction` agora força `OUT_FORMAT_OBJECT`; os SELECTs do store liam linhas como array e `cell()` devolvia `undefined` silenciosamente (versão de geofence, revogação de selo, monotonicidade de horímetro, dedupe de alerta). Teste de regressão em `server/src/lib/oracle-transaction.test.ts`.
- **Nav do console ancorada (B1 desbloqueado)**: Auditoria, Organizações e a nova Acessos apontam para âncoras reais em `/admin` (sem item "Em breve" morto).

- **S9 — Oracle-only completo e mergeado (PR #37)**: o Postgres saiu do runtime. `server/package.json` não tem mais `pg` nem `drizzle-orm`; o default de `APP_DB_PROVIDER` é `oracle` (`server/src/lib/app-storage.ts:14`) e leituras/mutações usam as tabelas `FR_*`.
- **Dossiê público (D0–D6) entregue em 07/09**: matriz de estados (D0), identidade pública (D1), ciclo de vida do selo (D2), histórico (D3), elo emissor com QR real (D4), assinatura Ed25519 + JWKS em `GET /api/public-key` (D5).
- **Hash chain ativo**: `ROW_HASH`/`PREV_HASH` são persistidos em `FR_SCORE_SNAPSHOTS` e `FR_EQUIPMENT_PROFILES` (`server/src/lib/oracle-app-store.ts:978` e `:1068`). Qualquer texto antigo que diga que a cadeia não foi ativada está incorreto.
- **Pendência aberta (D5 UI)**: a assinatura Ed25519 está implementada no backend (`server/src/lib/seal-signing.ts`), mas a UI do dossiê ainda não a verifica — `src/pages/Dossier.tsx` tem `SIGNATURE_VERIFICATION_AVAILABLE = false`.
- **S6 — S3 real + worker assíncrono (implementado local, 14/09)**: `S3StorageClient` real com credenciais via default provider chain (aceita `AWS_SESSION_TOKEN` das credenciais temporárias do lab), worker in-process com gate `EVIDENCE_WORKER_ENABLED` e confirm reforçado (sha256 recomputado, magic bytes, `headObject`). Verificado localmente (typecheck + suite server); **sem validação AWS real** porque os perfis AWS estão com `ExpiredToken`.
- **S9 — CI/runbook/compose (entregue, 14/09)**: `.github/workflows/ci.yml` (qualidade, sem deploy), `docs/runbooks/deploy-aws-demo.md` e `scripts/aws-demo-deploy.ps1`; `docker-compose.aws.yml` corrigido no volume do dev-storage (`./server/.dev-storage:/app/dist/.dev-storage`, read-write obrigatório para o PUT local). O deploy real em EC2/S3 segue pendente de credencial AWS válida.

- **Fase 0 — App shell responsivo** (frontend): navegação config-driven por role (`src/components/shell/nav-config.ts`), rail desktop 250px, top bar compacta e bottom nav + FAB no mobile, redirect pós-login para a home da role, `SyncWidget` global (fila IndexedDB real), `FarmContext` (fazenda atual via `GET /api/farms`), `UserMenu` (UserButton do Clerk themado). Clerk themado via `src/lib/clerk-appearance.ts` (aplicado no ClerkProvider) e Motion com `MotionConfig reducedMotion="user"`. Sem AnimatePresence de rota (decisão registrada).
- **Fase 1 — Configuração segmentada** (`/settings`): console (política do produto, integrações reais via `/api/admin/overview`, organizações) e produtor (perfil Clerk, fazendas reais, tema e device).
- **Fase 2 — Storage dev + Gemini real**: `LocalDevStorageClient` guarda as fotos em `server/.dev-storage/` e serve via `/dev-storage` (dev-only); o pipeline lê os bytes e o Gemini real recebe as fotos **inline (base64)**. Fluxo ponta a ponta verificado com `gemini-2.5-flash` (vistoria 75/ALTO, confiança 0.40, `PENDING_REVIEW`). Setup Clerk verificado: 3 roles em `public_metadata.role`, espelho `users` sincronizado.
- **Fase 2 — entregue**: reviewer em 3 passos (Contexto → Análise IA → Decisão), contrato de portfólio (`status`/`criticalFailuresCount`), `POST /api/seals/:id/revoke` + `GET /api/admin/seals` + `SealsSection`, `AssignmentsSection` (atribuição de revisor), fix CORP das fotos, copy unslopped.
- **Pendências**: S06/S07/S12 parciais (storage dev feito; S3 real/worker implementados localmente em 14/09, sem validação AWS real; QR assinado na F4); S10 (clima/geo) não entregue; fixture de demonstração (UX-06); P0 analytics (dashboard produtor, perfil overtime, portfólio analista) definido no handoff de analytics.

## Notes

### Produto — visão expandida

Plataforma **B2B2C equipment-first** de inspeção guiada de máquinas agrícolas com IA como **decision maker**, do operador offline ao selo de revenda auditável. Cada vistoria é um registro imutável no **perfil do equipamento**; o perfil acumulado sustenta o **Selo Sompo (CPC)** materializado em QR → **Dossiê de Saúde** para o comprador de usado.

**5 atores:**
1. **RURAL_USER** (produtor/operador) — vistoria guiada offline, histórico, perfil, selo próprio.
2. **FARM ORG ADMIN** — gestão de frota/fazendas/membros (módulo da mesma superfície RURAL_USER, gateado por membership).
3. **SOMPO_REVIEWER** — portfolio ranqueado, revisão humana de divergências/suspeitas, decisões auditáveis vinculadas à identidade.
4. **DATA_ADMIN_DEMO** — console técnico (logs, re-processamento, revogação; reset só em dev).
5. **COMPRADOR / REVENDA** — Dossiê público via QR, sem conta, LGPD-filtrado.

**O motor (o coração) — pivô 2026-08-18 (ADR-0001..0003):**
- **Estágio 1 — Gemini vistoria**: analisa **cada entrada** (3 fotos + checklist + contexto [modo/GPS/clima/telemetria]) e emite o **score de vistoria** em **formato B**: `riskScore` + classificação + **fatores por eixo** (condição física, conformidade operacional, contexto) + observações + **divergências** (checklist × visão) + flags + `ai_confidence` + `needs_human_review` + recomendação.
- **Estágio 2 — Gemini perfil**: consolida as **últimas N vistorias** (scores, fatores, evidências, história) e emite o **perfil do equipamento**: score do ativo, tendência, conformidade consistente, elegibilidade do Selo.
- **Backend = guardião de fatos**: veta por fato binário (anti-fraude, sanidade, estado, idempotência, imutabilidade) e **guarda o conflito** (divergência checklist × evidência → revisão humana obrigatória, nunca decisão silenciosa).

**Pipeline de ponta a ponta (12 passos, atualizado):**
operador offline → wizard guiado 4 passos → fila local (IndexedDB) → upload (S3 real é F4; em dev o `LocalDevStorage` grava em disco e o Gemini recebe as fotos **inline base64**) → **Gemini vistoria (score formato B)** → guardião de fatos (veto anti-fraude/sanidade) → **snapshot imutável** (score + fatores + raciocínio) → **Gemini perfil (veredito do ativo)** → produto (dashboards, ranking, histórico) → review humano (divergências/suspeitas) → **Selo QR → Dossiê de Saúde**.

### Princípios inegociáveis

1. **Gemini é o decision maker** — decide o score de vistoria e o perfil. Backend guarda fatos, não decide score (ADR-0001).
2. **Score em 2 níveis** — vistoria (evento, efêmero) + perfil (ativo, sustenta o Selo). Índice de risco operacional, **não probabilidade de sinistro** (ADR-0002).
3. **Formato B estruturado** — o modelo decide com o raciocínio à mostra: fatores por eixo, divergências, confiança (ADR-0003).
4. **Evidência imutável** — append-only, hash chain, não-repúdio (selo assinado Ed25519 server-side).
5. **Offline-first obrigatório** — 70% das propriedades sem rede; nunca bloquear a vistoria.
6. **Human-in-the-loop** — v1: selo exige revisão humana; divergência checklist × visão sempre vira revisão.
7. **LGPD** — strip EXIF no device, Gemini pago/Vertex `southamerica-east1`, retenção ~12m, consentimento explícito.

### Preferências

- Docs e issues em **pt-BR** · produto real/portfolio · **auth desde o primeiro commit** · marca Sompo (vermelho `#D4032F`, Open Sans, cards raio 15px, tema claro/escuro).
- Stack: React 19 + Vite 8 + **Bun** (front) · Express/Node (back) · **Clerk** (auth+RBAC) · **Gemini** (decision maker) · **Oracle (FR_\*, Oracle-only desde a S9)** · S3/CloudFront/Redis na F4.
- Skills por sessão: `obsidian-memory` (memória fiap-sompo), `grilling`, `domain-modeling`, `wayfinder`, `tdd`, `frontend-design`, `pest-testing`.

## Decisions so far

> Índice — o detalhe vive em cada ticket/ADR. Um item por decisão fechada.

- [Gemini decision maker](adr/../adr/0001-gemini-decision-maker.md) — Gemini decide o score; backend é guardião de fatos. Supersede a fronteira "IA extrai, motor decide" (2026-08-17).
- [Score em 2 níveis](adr/../adr/0002-two-level-score.md) — vistoria (evento) + perfil (ativo). Rejeita o espelho `latestRiskScore` do protótipo.
- [Formato B](adr/../adr/0003-structured-output-format-b.md) — structured output com fatores por eixo + divergências + confiança.
- [Risco hídrico/geo](adr/../adr/0004-risco-hidrico-contexto-veto.md) — é fato de contexto (eixo `context`) + veto de fato no guardião, **não** um score paralelo. PostGIS/ANA; fornecedor adere ao `clima-api-spec` (sem Tomorrow/OpenWeather ShareAlike).
- [Defog 2026-08-17/18](design/../design/defog-synthesis.md) — fluxo e2e B2B, modelo de dados canônico (20 tabelas), posição ML/DL (determinístico v1; ML só F2), selo/QR (token opaco + Ed25519). Red team em `design/defog-redteam.md`.
- [Clima](tickets/clima-api-spec.md) — Open-Meteo (primário) + Flood API; adapter obrigatório; sem dados → ATTENTION.
- [C2PA](tickets/c2pa-proveniencia.md) — postergado no MVP; anti-fraude em camadas + assinatura server-side quando entrar.
- [LGPD](tickets/lgpd-privacidade-fotos.md) — strip EXIF no device, Gemini pago/Vertex, consentimento, retenção ~12m.
- [Decisões do dono 2026-08-17] — produto real/portfolio, Clerk, Express/Node+EC2+RDS, repo `sompo-perceptron-v2`.
- [Motor F1 — design fechado](design/../design/contracts-canonicos.md) — rubrica/prompt da vistoria (formato B), perfil (N=5/12m, lê fatores estruturados), DDL Postgres, contrato OpenAPI; contratos canônicos unificados (C1–C13); P1–P7 decididos, P8 adiado. Fonte única de verdade para o código.
- [Gate F1 — decisões do dono](design/../design/contracts-canonicos.md) — Selo **100% humano** na v1 (auto-selo pós-v1), `MIN_FOR_ELIGIBILITY=2`, dossiê público LGPD **mínimo seguro** (sem série/cidade, motivo estruturado).
- [Topologia de tenants 2026-08-22] — org `SOMPO` = seguradora (detentora do portfólio); clientes = orgs `FARM`/`COOPERATIVA` criadas pela Sompo no console interno (`DATA_ADMIN_DEMO`); membership liga usuário à org cliente; revisor com `PORTFOLIO` enxerga farms das orgs cliente. Auto-serviço pós-v1. Execução: GH issue #17 (slice S16). Memória antiga de maio/junho (telemetria-first, WhatsApp RAG, geofencing) é histórico, não escopo.
- [Onboarding autosserviço e papéis](adr/../adr/0006-onboarding-autosservico-e-papeis.md) — supersede parcialmente a S16: a org `FARM` do produtor rural pessoa física nasce por autosserviço (`POST /api/onboarding/bootstrap`, idempotente); operador/analista/console pedem acesso e o `DATA_ADMIN_DEMO` aprova; o claim de papel é sempre escrito server-side no Clerk; CNPJ e e-mail passam a ser opcionais; a cerca operacional é passo do onboarding, não bloqueante (2026-09-15).

## Fog

- ~~**Motor (EM GRILL)**~~ → **DECIDIDO (F1)** — rubrica, prompt, perfil, schema e contrato fechados. Ver `docs/design/contracts-canonicos.md` (fonte única) · `rubric-vistoria.md` · `perfil-equipamento.md` · `schema-sql.md` · `api-contract.md`. P1–P7 decididos; P8 (calibração) adiado.
- **Decisões do dono do defog (D1–D17)** — auto-selo v1?, validade do selo, override do revisor, campos públicos do dossiê + base legal LGPD, onboarding/catálogo, `insurance_policies` na v1, etc. (ver `design/defog-synthesis.md` §5).
- **Escopo exato da v1** — selo + review humano mínimos vs estatística/QR; cronograma.
- **Deploy AWS concreto** — contas, custos, ordem de provisionamento, CI/CD (Fase 3). CI de qualidade, runbook de demo e script de deploy entregues em 14/09; provisionamento real e credenciais AWS ainda pendentes.
- **GH slices** — S04 (Clerk integrado e setup verificado 2026-08-23), S05, S08, **S09 (Oracle-only, PR #37)**, S11, S13, S16 (gestão de clientes/orgs, console + fixture) **entregues e fechadas**. Dossiê público D0–D6 entregue em 07/09. S06/S07/S12 **parciais** (storage dev feito; S3 real/worker/QR assinado na F4). S10 (clima/geo) não entregue. Fases 0, 1 e 2 entregues (shell, configuração, storage dev + Gemini inline, revogação de selo, portfólio com `status`/`criticalFailuresCount`, UI de atribuição de revisor).

## Tickets (design/pesquisa — `tickets/`)

> Frontier = open + unblocked + unclaimed. Bloqueios em `blocked_by` no frontmatter.

| Ticket | Tipo | Status | Bloqueado por |
|---|---|---|---|
| [upload-s3-assincrono](tickets/upload-s3-assincrono.md) | research | **parcial** (storage dev + S3 real/worker implementados localmente; sem validação AWS real) | — |
| [dossie-selo-qr](tickets/dossie-selo-qr.md) | grilling | open · **frontier** | — |
| [antifraude-camadas](tickets/antifraude-camadas.md) | research | open | upload-s3-assincrono |
| [clima-api-spec](tickets/clima-api-spec.md) | research | **resolved** ✓ | — |
| [geo-hidrico-contexto-veto](tickets/geo-hidrico-contexto-veto.md) | design | open · **frontier** (S10 clima/geo) | — |
| [c2pa-proveniencia](tickets/c2pa-proveniencia.md) | research | **resolved** ✓ | — |
| [lgpd-privacidade-fotos](tickets/lgpd-privacidade-fotos.md) | research | **resolved** ✓ | — |

## Mapa de aterrissagem — Oracle + telemetria (charting 2026-08-25)

Este mapa trata o produto como **Sompo Field Risk**. `Perceptron` é apenas o nome do grupo. A fronteira de dados é híbrida: inspeções/evidências do aplicativo de um lado e telemetria rodoviária real, anonimizada e externa, do outro. A telemetria não deve virar um terceiro score: entra como contexto operacional, evidência de tendência e possível agravante/veto factual, preservando as decisões dos ADR-0001/0002/0003/0004.

### Estado verificado (2026-09-13)

Este charting é de 2026-08-25 e as afirmações de estado abaixo foram superadas pela S9. Estado atual:

- O backend é **Oracle-only**: `server/package.json` não tem mais `pg` nem `drizzle-orm`; não há mais rota no caminho Postgres. O cutover e a remoção integral foram entregues na S9 (PR #37).
- O default de `APP_DB_PROVIDER` é `oracle` (`server/src/lib/app-storage.ts:14`).
- `ROW_HASH`/`PREV_HASH` estão ativos e persistidos (`server/src/lib/oracle-app-store.ts:978` e `:1068`).
- O dossiê público D0–D6 foi entregue em 07/09; a pendência aberta é a verificação de assinatura na UI (`src/pages/Dossier.tsx` → `SIGNATURE_VERIFICATION_AVAILABLE = false`).

Os blocos datados abaixo (P0–P4, "Resultado da estabilização do Postgres", "Evidência executada no Oracle") ficam como registro histórico do charting.

### Notes

- No charting, o backend estava acoplado ao PostgreSQL (`node-postgres` + Drizzle); a S9 removeu esse acoplamento do runtime. A migração exigiu uma camada de persistência compatível, matriz de tipos/constraints e ensaio de paridade — não foi troca de connection string.
- O Oracle acessível hoje contém as tabelas de telemetria legadas, mas não contém o schema do Sompo Field Risk. As tabelas de telemetria devem permanecer fonte somente leitura; o app precisa de um schema próprio, idealmente separado (`SOMPO_APP`).
- O produto já possui 20 tabelas reais no schema atual. Todas entram na matriz de migração; tabelas conceituais citadas em documentos, mas ausentes do código (`weather_snapshots`, `maintenance_records`, `insurance_policies`, `risk_alerts`, `telemetry_snapshots`), precisam de decisão explícita antes de serem adicionadas.
- O gap mais visível para a demonstração é o Perfil do Equipamento: a timeline consulta apenas resumos e não abre a vistoria nem suas três fotos. O Reviewer já possui um espelho detalhado reutilizável.
- A apresentação deve declarar: “telemetria operacional real, anonimizada, de origem externa, importada/reproduzida no Sompo Field Risk”. Não deve sugerir que o app capturou a telemetria nem que a fonte rodoviária é uma fonte agrícola.

### Decisions so far

- Preservar o PostgreSQL até haver paridade verificável e rollback ensaiado; Oracle começa como alvo de um vertical slice e leitura controlada da telemetria.
- Criar um crosswalk explícito entre `equipment.id` e identificadores Oracle (`FROTA_ID`, `CONTRATO_ID`, `CLIENTE_ID`), com origem, vigência, confiança e status. Não fazer casamento por nome ou serial.
- Normalizar somente os agregados/contextos necessários para o produto; não copiar milhões de eventos brutos para o banco do app.
- Expor proveniência, período, anonimização, qualidade e natureza histórica/replay na API e na UI. Evidência sintética de inspeção deve continuar identificada como sintética.

### Fog

- Oracle driver/ORM, tipo de UUID, JSON, booleanos, arrays, índices parciais, `MERGE`, triggers PL/SQL e estratégia de migração ainda precisam de spike técnico.
- Falta confirmar se a migração para Oracle é requisito de avaliação ou decisão arquitetural, e qual schema/conta Oracle será autorizado para o app.
- Falta validar a admissibilidade da telemetria rodoviária anonimizada para a apresentação, o nível de granularidade geográfica e o período de replay.
- Falta reconciliar os modelos conceituais dos documentos com as 20 tabelas efetivamente implementadas.
- S3/worker assíncrono, scheduler de expiração de selo e operação AWS ainda não são equivalentes de produção; o estado atual usa storage local/dev e jobs manuais.

### Tickets de charting

| Ticket | Tipo | Status | Bloqueado por |
|---|---|---|---|
| [inventario-verdade-sompo-field-risk](tickets/inventario-verdade-sompo-field-risk.md) | research | open · **frontier** | — |
| [perfil-inspecao-fotos](tickets/perfil-inspecao-fotos.md) | task | open | inventario-verdade-sompo-field-risk |
| [proveniencia-telemetria-externa](tickets/proveniencia-telemetria-externa.md) | research | open | inventario-verdade-sompo-field-risk |
| [vinculo-equipamento-frota-oracle](tickets/vinculo-equipamento-frota-oracle.md) | task | open | inventario-verdade-sompo-field-risk |
| [modelo-oracle-completo](tickets/modelo-oracle-completo.md) | research | open | inventario-verdade-sompo-field-risk |
| [spike-persistencia-oracle-paridade](tickets/spike-persistencia-oracle-paridade.md) | prototype | open | modelo-oracle-completo |
| [adaptador-telemetria-oracle](tickets/adaptador-telemetria-oracle.md) | prototype | open | proveniencia-telemetria-externa, vinculo-equipamento-frota-oracle |
| [fluxo-decisao-hibrida](tickets/fluxo-decisao-hibrida.md) | task | open | adaptador-telemetria-oracle, proveniencia-telemetria-externa |
| [central-operacao-proveniencia](tickets/central-operacao-proveniencia.md) | task | open | adaptador-telemetria-oracle |
| [cutover-rollback-oracle](tickets/cutover-rollback-oracle.md) | task | open | spike-persistencia-oracle-paridade, fluxo-decisao-hibrida |

## Roadmap de execucao atualizado (2026-08-25)

### Estado verificado nesta sessao

- P0.1 esta implementada: fixture canonico, escopo owner-only e marcador de vistorias minhas.
- P0.2 esta implementada no frontend: selo ativo so e afirmado quando existe `currentSeal.status = ACTIVE`; `equipment.status` sozinho nao basta.
- P0.3 esta estabilizada no Postgres: `equipment.status`, a cadeia de perfis e a projecao selo → QR derivam de definicoes deterministicas; a auditoria persistida e a reconciliacao transacional passaram sem drift.
- P0.5 esta implementada no codigo: a timeline abre o detalhe compartilhado e a miniatura trata URL ausente/403 sem ficar presa em “Carregando foto…”.
- P0.6 esta implementada no contrato: o KPI de selos ativos vem do resumo backend escopado, nao de uma pagina truncada de perfis.
- P1.1–P1.4 foram executadas nesta sessao: inventario Oracle read-only, contrato de proveniencia, crosswalk conservador e vertical slice de leitura foram implementados e validados; o crosswalk de negocio continua pendente.
- A validacao visual autenticada confirmou o detalhe produtor com tres fotos, 13 equipamentos no escopo e o KPI de 2 selos ativos. A mesma verificacao abriu uma vistoria propria com as tres evidencias e nao produziu erros de aplicacao.
- P0.4 agora esta documentada em `docs/wayfinder/tickets/upload-s3-assincrono.md`: staged fica fora de historico, perfil, score, selo e analytics; nao ha cleanup automatico nesta fase.
- A reconciliacao controlada foi executada somente depois de snapshot e auditoria read-only. O cluster legado foi removido em uma transacao separada, depois de um snapshot de rollback; o `audit_log` imutavel da revogacao foi preservado. O schema `FR_*` e os dados canonicos foram migrados para Oracle com marcador idempotente; na S9 as rotas principais passaram a usar somente Oracle.

### Resultado da estabilizacao do Postgres (2026-08-25)

- Snapshot de rollback: `artifacts/db-snapshots/sompo-field-risk-before-normalize-20260825.dump` (Postgres 16.15).
- Ownership: 77 vistorias deterministicas, 77 vistorias totais, 77/77 atribuidas ao usuario canonico; `wrong_owner`, sidecar, EXIF, farm e organization = 0.
- Completude: evidencias 3/3, checklist, analise Gemini, snapshot, decisao terminal e perfil vigente = 0 falhas.
- Espelhos derivados corrigidos: Caterpillar 938M, JF C12000 e Semeato SH 1400. Depois da transacao: status, perfil vigente, selo vigente e QR = 0 divergencias.
- O banco agora tem 12 equipamentos e 77 vistorias, exatamente o conjunto canonico. O cluster legado `SERIAL-DEMO-001` foi removido com seus dependentes e raizes exclusivas (`Fazenda Demo` / `Fazenda Santa Clara`); a trilha imutavel de auditoria permaneceu preservada.
- Permanecem 15 `evidence_assets` sem `inspection_id` e uma chave de idempotencia `IN_PROGRESS`. Sao dados staged/operacionais, nao parte do fixture canonico; nao foram apagados automaticamente.
- Guard rail da fase Postgres (histórico): `db:fixture:reconcile` exigia `FIXTURE_RECONCILE_ALLOW=1`, `NODE_ENV` diferente de production e `current_database() = sompo_field_risk`. O script foi removido junto com o Postgres na S9.

### Regra operacional desta fase

Consultas read-only e reconciliacoes controladas so podem ocorrer em gates explicitos, com snapshot, identificacao do banco, transacao, contagem e auditoria antes/depois. O legado ja foi removido com rollback ensaiado; na S9 o runtime passou a ser Oracle-only e as seeds/migracoes Oracle sao o unico caminho de schema. O crosswalk de telemetria segue pendente.

### Definition of Done transversal de cada slice

1. Contrato e criterio de aceite escritos antes da implementacao.
2. Teste red-green da regra de negocio e teste de regressao do escopo.
3. Backend e frontend consumindo o mesmo DTO, sem decisao de score no cliente.
4. Validacao visual autenticada em desktop e mobile quando a slice tocar UI.
5. Evidencia registrada no handoff: diff, comandos, resultado e bloqueios.
6. Revisao adversarial: escopo, imutabilidade, LGPD, idempotencia e ausencia de dados fora do tenant.

### Fase P0 — fechar a verdade do produto atual sem tocar no banco

| Slice | Entrega | Dependencias | Gate |
|---|---|---|---|
| P0.1 | Paridade de identidade e escopo: usuario canonico do fixture, owner-only em historico/detalhe, marcador de vistorias minhas | concluida nesta sessao | fixture auditavel e nenhum link produtor para vistoria fora do owner |
| P0.2 | Semantica de selo: remover inferencia de `APPROVED_SEAL` sem selo `ACTIVE`; alinhar badge, KPI e perfil | P0.1 | UI so chama selo ativo quando o DTO traz selo `ACTIVE` |
| P0.3 | Fixture derivada: status do equipamento, perfil vigente, selo vigente e QR devem ser derivados de uma fonte unica; cenarios de pending/rejected/expired continuam intencionais | P0.2 | **concluida**: auditoria persistida e reconciliacao Postgres sem contradicao ou duplicacao de selo ativo |
| P0.4 | Evidencia staged: separar uploads sem `inspection_id` de evidencia de vistoria; documentar politica de limpeza/retencao sem apagar nesta fase | P0.1 | nenhuma evidencia de fixture fica orfa; staged fica explicitamente rotulada |
| P0.5 | Perfil do equipamento: timeline abre o detalhe reutilizado e as tres fotos da vistoria; owner/reviewer mantem espelhos corretos | P0.1 | fotos carregam com URL autorizada, 403 vira estado tratado e nao link quebrado |
| P0.6 | Contrato de analytics: score de evento, score de perfil, cobertura, selo e recomendacao com origem explicita | P0.2, P0.3 | nenhum agregado usa campo estatico ou inferencia do frontend |

**Gate P0 de persistencia:** typecheck, lint, build, testes, auditoria read-only e validacao visual autenticada passaram; a reconciliacao e a remocao do cluster legado foram transacionais e produziram relatorios verdes. O avanco para Oracle ainda depende da politica dos 15 staged, da chave `IN_PROGRESS`, do schema/driver Oracle e do crosswalk de telemetria.

### Fase P1 — contrato de telemetria e vinculo sem migrar o app

O contrato preliminar esta documentado em `docs/wayfinder/contracts/oracle-telemetry-readonly.md`. A implementacao do driver e a leitura de Oracle continuam bloqueadas até haver schema/conta autorizados, versão do Oracle, escopo temporal e regra de admissibilidade da telemetria.

| Slice | Entrega | Dependencias | Gate |
|---|---|---|---|
| P1.1 | Inventario Oracle read-only: tabelas, colunas, chaves, periodo, granularidade, qualidade e natureza anonimizada | P0 | relatorio de origem sem copiar eventos para o app |
| P1.2 | Crosswalk explicito `equipment.id` ↔ `FROTA_ID`/`CONTRATO_ID`/`CLIENTE_ID`, com origem, vigencia, confianca e estado | P1.1 | zero casamento por nome/modelo/serial; ambiguidades ficam pendentes |
| P1.3 | Contrato de proveniencia: `source`, `sourceType`, `capturedAt`, `period`, `anonymized`, `replay`, `quality`, `mappingStatus` | P1.1, P1.2 | API e UI conseguem explicar que a telemetria e externa, rodoviaria, anonimizada e historica/replay |
| P1.4 | Vertical slice read-only de telemetria: um equipamento, uma janela temporal e agregados minimos | P1.2, P1.3 | consulta parametrizada, timeout, limites de linhas e nenhum write no Oracle |
| P1.5 | Superficie de produto: contexto operacional no perfil/análise, sem terceiro score e sem dizer que o app capturou a telemetria | P1.4, P0.6 | origem e limites aparecem junto do insight e nao como dado agricola inventado |

**Gate P1:** um fluxo demonstravel em que um equipamento do fixture exibe uma janela de telemetria Oracle com crosswalk e proveniencia, sem alterar o Postgres e sem misturar telemetria no score de risco.

### Evidencia executada no Oracle (2026-08-25)

- O schema de aplicacao foi criado no usuario `RM570574` com prefixo `FR_`; as tabelas legadas `TB_CONTRATO_EVENTO` e `TB_CONTRATO_FROTA_MOV_EVENTO_ABERTO` nao foram alteradas.
- A carga v2 do Postgres preservou as 20 tabelas do app: 7 usuarios, 4 organizacoes, 4 farms, 12 equipamentos, 77 vistorias, 616 itens de checklist, 246 evidencias (231 vinculadas e 15 staged), 77 analises Gemini, 76 snapshots, 76 perfis, 72 decisoes, 4 selos, 4 QR tokens e 27 chaves de idempotencia.
- Ownership verificado no Oracle: 77/77 vistorias pertencem ao operador canonico; evidencias vinculadas nao possuem orfas. A reexecucao foi idempotente: todas as 246 linhas foram reconhecidas pela chave primaria, sem perda silenciosa.
- No charting, o driver `oracledb` e o migrador eram um vertical slice; o backend ainda usava Drizzle/Postgres nas rotas. A S9 (PR #37) concluiu o cutover: o runtime e Oracle-only e `pg`/`drizzle-orm` foram removidos.
- O leitor `GET /api/equipment/:id/telemetry` so consulta Oracle com crosswalk `CONFIRMED`. Sem crosswalk, a resposta e `MAPPING_PENDING`; nao existe casamento automatico por nome, modelo ou serial.
- Nao existe crosswalk autorizado entre os 12 equipamentos agricolas e `FROTA_ID` rodoviario. Portanto, a UI nao deve renderizar telemetria como se fosse daquele equipamento nesta fase.

### Fase P2 — paridade de persistencia e modelo Oracle do app

| Slice | Entrega | Dependencias | Gate |
|---|---|---|---|
| P2.1 | Spike de driver/persistencia: `node-oracledb`, pool, transacao, UUID, JSON, boolean, timestamp, paginação e erros | P1 | prototipo reproduz create/read/update permitido/rollback com testes automatizados |
| P2.2 | Matriz das 20 tabelas implementadas: tipos, constraints, indices, FKs, triggers append-only, hashes e equivalentes Oracle | P2.1 | cada diferenca tem decisao; tabelas conceituais ausentes nao entram escondidas |
| P2.3 | Schema `SOMPO_APP` separado do legado de telemetria; migrations Oracle versionadas e idempotentes | P2.2 | aplicar duas vezes e rollbackar sem drift |
| P2.4 | Adapter de repositorio: rotas/pipeline nao conhecem SQL de Postgres nem Oracle | P2.1, P2.2 | suite de contrato roda contra Postgres e Oracle com os mesmos resultados |
| P2.5 | Fixture dual-target: mesmas definicoes deterministicas geram dados equivalentes nos dois bancos, sem tocar telemetria legada | P2.3, P2.4 | contagens, FKs, escopo, hashes e estados batem |

**Gate P2:** paridade automatizada dos fluxos do produtor, reviewer, admin, dossie e telemetria read-only; nenhum cutover ainda.

### Fase P3 — migracao controlada do Postgres para Oracle

| Slice | Entrega | Dependencias | Gate |
|---|---|---|---|
| P3.1 | Export/import versionado das 20 tabelas do app, com manifest de contagem/hash por tabela | P2.5 | sem perda, duplicacao ou quebra de FK |
| P3.2 | Reexecucao do fixture no Oracle usando o usuario canonico configurado, sem UPDATE manual de fatos capturados | P2.5 | auditoria P0 verde no Oracle |
| P3.3 | Dual-read shadow: mesma requisicao comparada entre Postgres e Oracle, sem expor divergencia silenciosa | P3.1, P3.2 | divergencias classificadas e zero critica no vertical slice |
| P3.4 | Cutover por feature flag para leitura, depois escrita; telemetria continua read-only | P3.3 | health, latencia, erros e auditoria observaveis |

### Fase P4 — rollback e operacao

| Slice | Entrega | Dependencias | Gate |
|---|---|---|---|
| P4.1 | Runbook de cutover/rollback, backup, janela, owner e criterio de abortar | P3.3 | rollback praticado em ambiente de ensaio |
| P4.2 | Observabilidade: requestId, erro por adapter, latencia, contagem de linhas, freshness e qualidade da telemetria | P3.3 | dashboard operacional e alertas minimos |
| P4.3 | Remover dependencias acidentais de Postgres, fechar S3/worker/scheduler e documentar limites da demo | P4.1, P4.2 | build de release reproduzivel e handoff para apresentacao |

### Ordem de delegacao por agente

Cada slice deve ser executada em sequencia: `pesquisa/contrato` → `implementacao TDD` → `review adversarial` → `validacao visual` → `handoff`. O agente de implementacao nao toca banco compartilhado; o agente de validacao usa fixtures, mocks ou um ambiente isolado. O proximo trabalho e fechar o crosswalk autorizado e implementar o adapter/dual-read das rotas, seguido por cutover e rollback ensaiados. O vertical slice Oracle ja existe; ele nao deve inventar vinculos entre equipamentos agricolas e a frota rodoviaria anonimizada.
