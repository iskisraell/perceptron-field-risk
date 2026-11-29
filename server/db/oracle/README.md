# Slice Oracle do Sompo Field Risk

Esta pasta contém o slice de persistência Oracle do produto.

## Estado (S9 / ADR-0005)

O produto é **Oracle First**: o runtime lê e escreve o domínio exclusivamente no schema
`FR_*` (via `OracleAppReader`/`OracleAppStore`). O Postgres foi **removido integralmente**
(gate S9): não há mais cliente `pg`/`drizzle-orm`, schema Drizzle, migrações ou fixtures
de carga Postgres. O loader one-shot `migrate.ts` (Postgres → Oracle) também foi removido
— o snapshot `2026-08-25-fr-app-v2` já está aplicado no Oracle; a evolução do schema
passa a ser exclusivamente via `db:oracle:versions`.

A DDL cria as tabelas `FR_*` com checks, FKs de ciclo, uniques, índices de escopo e
proteções append-only. As tabelas legadas de telemetria (incluindo `TB_CONTRATO_EVENTO`)
não são alteradas nem copiadas; continuam sendo fonte externa read-only.

## Executar localmente

Defina as variáveis apenas no ambiente do processo:

```powershell
$env:ORACLE_USER = '<usuario>'
$env:ORACLE_PASSWORD = '<senha>'
$env:ORACLE_CONNECT_STRING = '<connect-string>'
bun run db:oracle:versions
```

As migrações **versionadas e incrementais** do schema (`db:oracle:versions`) aplicam
steps idempotentes registrados em `FR_SCHEMA_MIGRATIONS` (ex.: v3 = `FR_USERS_ROLE_CK`
aceita `FIELD_OPERATOR`; v8 = `FR_FARMS.CROP_TYPE`). Cada step tem guarda `alreadyApplied`
+ marcador de versão; DDL é auto-commit e o marcador é commitado explicitamente.

Depois de migrar, o check de saúde é somente leitura:

```powershell
bun run db:oracle:check
bun run db:oracle:app-check
```

## Catálogo de checklist

Os 8 itens canônicos do catálogo vivem no módulo neutro `src/lib/checklist-catalog.ts`
(seed `checklistItemsCatalogSeed`) — sem dependência de banco. Um futuro seed Oracle do
`FR_CHECKLIST_CATALOG` pode reutilizá-lo via `MERGE` idempotente por `ITEM_CODE`.

## Notas de evidência da carga histórica

No ensaio de 2026-08-25, o Oracle terminou com 77 inspeções, 12 equipamentos, 616 itens
de checklist, 249 evidências, 77 análises Gemini, 76 snapshots, 76 perfis, 72 decisões,
4 selos, 4 QR tokens e 27 chaves de idempotência. As 77 inspeções ficaram ligadas ao
operador canônico do fixture.

`FR_EVIDENCE_SLOT_UQ` é um índice baseado em função: só aplica a unique `(INSPECTION_ID,
SLOT)` quando existe `INSPECTION_ID`, reproduzindo a unique parcial do PostgreSQL e
preservando evidências staged repetidas por slot.
