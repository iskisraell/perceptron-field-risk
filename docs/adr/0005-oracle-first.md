# 0005 — Oracle First: schema FR_* transacional, Postgres removido integralmente

O produto passa a ler e escrever o domínio diretamente no schema `FR_*` do Oracle. O Postgres deixa de ser write model de produção e o destino da estratégia é a **remoção integral** dele do repositório e da estratégia de testes. A telemetria legada Oracle permanece somente leitura — a aplicação nunca insere, atualiza ou apaga tabelas legadas.

## Status

accepted (2026-08-26) · decisão do dono · ancorado em ADR-0001/0002/0003/0004 e no roadmap [`roadmap-oracle-first-operacao-alertas.md`](../../../Downloads/sompo-reuniao-2026-08-26-analysis-final/roadmap-oracle-first-operacao-alertas.md) · ticket de rastreio GitHub #30 e mapa Wayfinder #23.

## Context

O repositório já possui um vertical slice de leitura Oracle validado: 20 tabelas `FR_*` espelhadas do modelo Postgres, um `OracleAppReader` read-only cobrindo contexto, fazendas, frota, vistorias, evidências, perfis, reviewer e analytics, triggers append-only, checks e constraints. O modo `APP_DB_PROVIDER=oracle` lê `FR_*` e rejeita mutações não portadas com `409` (`oracleMutationUnavailable`).

Três fatos verificados no código motivam este ADR:

1. **As mutações do produto ainda são Postgres.** `POST /api/inspections`, confirmação de evidência, fazendas, decisões de reviewer e partes de equipment respondem `409` no modo Oracle — ou seja, o modo Oracle hoje é "leitura validada", não Oracle First.
2. **Existe risco híbrido silencioso.** `seals.ts` (revogação), `webhooks.ts` (sync Clerk), `dossier.ts` (log de acesso) e `admin.ts` continuam lendo/escrevendo Postgres mesmo com `APP_DB_PROVIDER=oracle`, criando dois espelhos divergentes de usuário, selo e log.
3. **O contrato restringe os papéis antigos** (`RURAL_USER`, `SOMPO_REVIEWER`, `DATA_ADMIN_DEMO`) e não contém a entidade de operação, o ledger de horímetro, os alertas, o crosswalk nem a geofence que a operação de campo exige.

A reunião de 2026-08-26 confirmou a decisão de negócio: a nova camada de operação de campo (operador → vistoria de abertura → operação com pausa/retomada/finalização → alertas operacionais) precisa de persistência transacional Oracle-native desde o primeiro vertical slice.

## Considered options

- **Manter Postgres como harness permanente de testes/contrato** — rejeitado pelo dono. A opção 2 do roadmap (produção Oracle, Postgres só como harness local) foi considerada, mas o dono decidiu que o Postgres deve ser **removido integralmente**: ele não permanece como infraestrutura de longo prazo nem como estratégia de comparação.
- **Dual-write Postgres + Oracle em runtime** — rejeitado. Reintroduz a complexidade de reconciliação, os dois espelhos e o risco de divergência que este ADR quer eliminar. O migrador Postgres → Oracle permanece apenas como ferramenta de carga/reconciliação de transição, não como repositório de runtime.
- **Oracle First com remoção integral em estágios** — **adotado** (ver Consequências). O destino é a remoção total; a eliminação física do Postgres acontece por estágios para não quebrar o produto enquanto os writers Oracle não existem.

## Decision

1. `FR_*` é o schema transacional canônico do produto no Oracle. Rotas, pipeline, jobs, idempotência, auditoria, evidência, identidade, Selo e operações leem e escrevem Oracle.
2. As tabelas legadas de telemetria (ex.: `TB_CONTRATO_EVENTO`) continuam somente leitura; a aplicação nunca executa `INSERT`, `UPDATE` ou `DELETE` nelas.
3. O Postgres deixa de ser write model de produção e será **removido integralmente** do repositório e da estratégia de testes. Durante a transição (slices S0–S8) o código Postgres permanece apenas como compat de leitura/migração, marcado como deprecated, e é apagado no gate S9 — não vira harness permanente.
4. `APP_DB_PROVIDER=postgres` deixa de ser o caminho recomendado; `oracle` passa a ser o modo de produção/desenvolvimento.
5. O migrador Postgres → Oracle é ferramenta de carga/reconciliação de transição, não repositório de runtime.
6. A permissão do usuário do app no Oracle alcança somente `FR_*`; nenhuma permissão de escrita alcança as tabelas legadas.

## Consequences

- **S0 (congelamento de contrato):** nenhuma feature nova que escreva no Postgres; `FIELD_OPERATOR` entra no contrato de papéis; estados/eventos de operação e manifestação de `measured`/`estimated`/`replay`/`mappingStatus` são definidos no contrato; README, onboarding, `schema-sql.md`, `api-contract.md` e tickets antigos são atualizados.
- **S1 (writer Oracle mínimo):** `OracleAppStore` com pool, binds, UTC, CLOB JSON, paginação e mapeamento de erro; transaction wrapper + audit log; idempotência Oracle; portar as rotas híbridas (revogação de Selo, dossiê/log de acesso, admin e webhook Clerk) — o gate que elimina o híbrido silencioso.
- **S1·c (migrations versionadas):** a DDL Oracle passa a ser versionada via `FR_SCHEMA_MIGRATIONS`; a role CHECK `FR_USERS_ROLE_CK` recebe `FIELD_OPERATOR`; as tabelas novas (operations, operation_events, meter_readings, operational_alerts, alert_events, equipment_crosswalk, weather_snapshots, hydric_snapshots, geofences, location_evaluations, market_valuations, field_assignments) entram no schema de produto.
- **S3–S8:** operação, horímetro, replay de telemetria, alertas, clima/hídrico, geofence e visões são construídos sobre Oracle; o frontend nunca decide score nem fabrica chegada de alerta (replay é controlado pelo servidor).
- **S9 (gate de remoção):** após paridade de contratos, rollback ensaiado e health checks Oracle separados da telemetria legada, o Postgres é removido do repositório (schema Drizzle, migrations, deps e docs). Bloqueio de qualquer write Postgres em runtime.
- **Auditoria e imutabilidade** continuam valendo em Oracle: append-only triggers, hash chain, `createdAt`/`occurredAt`/`capturedAt` em UTC, JSON em CLOB com versão de schema.

## Links

- Mapa Wayfinder: [docs/wayfinder/map.md](../wayfinder/map.md)
- Ticket Oracle First: GitHub #30 · contrato de operação: GitHub #24 · operador de campo: GitHub #25 · alertas/replay: GitHub #26
- Contratos canônicos: [docs/design/contracts-canonicos.md](../design/contracts-canonicos.md) · API: [docs/design/api-contract.md](../design/api-contract.md)
