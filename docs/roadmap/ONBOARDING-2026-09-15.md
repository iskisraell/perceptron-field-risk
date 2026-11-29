# Onboarding autosservico do produtor e papeis — execucao 2026-09-15

> Roadmap vivo desta entrega. Decisao: `docs/adr/0006-onboarding-autosservico-e-papeis.md` (aceito).
> Branch: `feat/onboarding-produtor-e-papeis`. Escopo: backend (org FARM + papel + fila de aprovacao),
> frontend (fluxo de onboarding apresentavel no pitch) e cerca operacional desenhavel no desktop e no mobile.

## 1. Problema e resultado

Hoje o signup nao fecha o loop: o usuario entra como `RURAL_USER` no espelho (`server/src/routes/webhooks.ts:26`),
mas nao tem org nem fazenda, entao `POST /api/farms` responde 403 (`server/src/routes/farms.ts:37`) e
`/dashboard`/`/farms` ficam vazios para sempre. O claim de role nem existe no Clerk para signups novos.

Resultado alvo:
1. O usuario escolhe quem e no primeiro acesso. Produtor rural e autosservico; os demais papeis viram
   pedido PENDING e o admin aprova no console (escrita server-side do claim via Clerk).
2. O produtor cria a primeira fazenda com endereco, desenha a cerca operacional no mapa (desktop e mobile),
   cadastra o primeiro equipamento e pode repetir o ciclo para outras fazendas.
3. O onboarding narra o produto (vistoria guiada -> perfil do equipamento -> Selo Sompo -> Dossie) e serve
   como a propria demonstracao do pitch.

## 2. Contrato congelado

### 2.1 Banco (Oracle, migracoes v9 e v10 em `server/db/oracle/migrations.ts`)

- **v9 `2026-09-15-fr-app-v9`**: `ALTER TABLE FR_ORGANIZATIONS MODIFY (CNPJ VARCHAR2(40) NULL)`.
  Mantem o UNIQUE (Oracle permite multiplos NULL). Guarda: `USER_TAB_COLUMNS.NULLABLE = 'Y'`.
- **v10 `2026-09-15-fr-app-v10`**: `FR_ROLE_REQUESTS`:

```sql
CREATE TABLE FR_ROLE_REQUESTS (
  ID VARCHAR2(36) NOT NULL PRIMARY KEY,
  USER_ID VARCHAR2(36) NOT NULL REFERENCES FR_USERS(ID),
  CLERK_ID VARCHAR2(255) NOT NULL,
  REQUESTED_ROLE VARCHAR2(40) NOT NULL,
  STATUS VARCHAR2(30) DEFAULT 'PENDING' NOT NULL,
  NOTE VARCHAR2(500),
  DECIDED_BY VARCHAR2(36) REFERENCES FR_USERS(ID),
  DECISION_NOTE VARCHAR2(500),
  REQUESTED_AT TIMESTAMP WITH TIME ZONE DEFAULT SYSTIMESTAMP NOT NULL,
  DECIDED_AT TIMESTAMP WITH TIME ZONE,
  CONSTRAINT FR_ROLE_REQ_ROLE_CK CHECK (REQUESTED_ROLE IN ('FIELD_OPERATOR','SOMPO_REVIEWER','DATA_ADMIN_DEMO')),
  CONSTRAINT FR_ROLE_REQ_STATUS_CK CHECK (STATUS IN ('PENDING','APPROVED','REJECTED'))
)
```

Indices: `FR_ROLE_REQ_STATUS_IX (STATUS, REQUESTED_AT)`, `FR_ROLE_REQ_USER_IX (USER_ID, STATUS)` e
`FR_ROLE_REQ_PENDING_UQ` unico funcional `(CASE WHEN STATUS = 'PENDING' THEN USER_ID END)` — garante um
PENDING por usuario; replay cai em ORA-00001 e a rota devolve o pedido existente. Guarda: `USER_TABLES`.
O DDL canonico de `schema.ts` tambem recebe a tabela/indices e o CNPJ nullable.

### 2.2 API

Todas as rotas de onboarding exigem **sessao** (Clerk), nao exigem role no claim — usuario novo nao tem role.
Novo helper `sessionAuthed` em `server/src/lib/http.ts` + `requireSession()` em `server/src/middleware/requireRole.ts`.

**`GET /api/onboarding/status`** (sessao)

```ts
{
  state: 'NEEDS_ROLE' | 'AWAITING_ROLE_APPROVAL' | 'NEEDS_FARM' | 'READY'
  role: Role | null                 // claim assinado
  organizationId: string | null     // primeira org FARM do usuario
  organizationName: string | null
  farmsCount: number
  pendingRoleRequest: { id, requestedRole, requestedAt, note } | null
}
```

Derivacao: sem claim -> PENDING existe? `AWAITING_ROLE_APPROVAL` : `NEEDS_ROLE`. Com claim
`RURAL_USER` -> tem fazenda? `READY` : `NEEDS_FARM`. Com outro claim -> `READY`.

**`POST /api/onboarding/bootstrap`** (sessao) — body `{ organizationName?: string }` (schema estrito, `{}` ok)

- Idempotente. Se o usuario ja tem org FARM com membership OWNER/ADMIN ACTIVE, devolve a mesma org (200).
- Se `FR_USERS` ainda nao tem o usuario (webhook atrasado), faz backfill via Clerk
  (`clerkAdmin.getUserProfile`) e espelha com `store.upsertUser`.
- Claim existente e != `RURAL_USER` -> 409 `STATE_CONFLICT`.
- Cria org `FARM` (nome default `Fazendas de ${user.name}`, `cnpj = null`) + membership `OWNER`/`ACTIVE`
  na mesma transacao + `writeAudit` CREATE.
- Escreve o claim `public_metadata.role = RURAL_USER` no Clerk **somente** se o claim esta ausente
  (server-side; nunca autoatribuido pelo cliente). Falha do Clerk -> 500 com mensagem de retry
  (replay e recuperavel porque a org ja existe e o claim e reescrito).
- Resposta: `{ organizationId, organizationName, created, role: 'RURAL_USER' }`.

**`POST /api/onboarding/role-requests`** (sessao) — body `{ requestedRole: 'FIELD_OPERATOR'|'SOMPO_REVIEWER'|'DATA_ADMIN_DEMO', note?: string }`

- Claim existente -> 409. PENDING existente -> 200 devolvendo o mesmo pedido (replay). Senao 201.
- Resposta: `{ id, requestedRole, status: 'PENDING', requestedAt, created }`.

**Admin (`authed(['DATA_ADMIN_DEMO'])` em `server/src/routes/admin.ts`)**

- `GET /api/admin/role-requests?status=PENDING|APPROVED|REJECTED|ALL&page&pageSize`
  -> `serializePage(rows, page, pageSize, total)` no envelope `Page` do contrato (`{ data, page, pageSize, total, hasMore }`),
  cada linha `{ id, requestedRole, status, note, requestedAt, decidedAt, decidedBy, decisionNote, userId, userName, userEmail, clerkId }`.
- `POST /api/admin/role-requests/:id/decide` body `{ decision: 'APPROVE'|'REJECT', note?: string }`.
  - APPROVE: escreve o claim no Clerk (`clerkAdmin.setUserRole`), espelha `FR_USERS.ROLE` e marca APPROVED.
  - REJECT: marca REJECTED com nota. Pedido nao-PENDING -> 409; id inexistente -> 404. `writeAudit`.

### 2.3 Clerk server-side — `server/src/lib/clerk-admin.ts`

```ts
export const clerkAdmin = {
  getUserProfile(clerkId): Promise<{ email, name, role: Role | null } | null>
  setUserRole(clerkId, role: Role): Promise<void>
}
```

`clerkClient` de `@clerk/express`. Testes mockam este modulo (nao o SDK).

### 2.4 Frontend (resumo; detalhe nas slices)

- `apiClient.onboarding.{status,bootstrap,requestRole}` e `apiClient.admin.roleRequests.{list,decide}` em `src/lib/api.ts`.
- `/onboarding` fora do `AppShell` (como `/dossier/:token`), acessivel a qualquer sessao via `RequireRole` sem roles.
- `HomeRedirect`: autenticado sem role -> `/onboarding`.
- `AppShell` sem role -> encaminha para `/onboarding` (fallback "Preparando seu acesso" enquanto resolve).
- Fluxo: intro (pitch do produto) -> papel -> fazenda (endereco + cerca) -> equipamento -> mais fazenda? -> fim.
- `Farms` ganha CTA de criacao (estado vazio e acao no header) apontando para `/onboarding`.

## 3. Slices e status

| Slice | Entrega | Dono | Status |
|---|---|---|---|
| O-B | Backend: migracoes v9/v10/v11, store/reader, `clerk-admin`, rotas onboarding + fila admin, `sessionAuthed`, testes | agent backend + orquestrador | `done` |
| O-F | Frontend: api.ts, `/onboarding`, copy, HomeRedirect/AppShell, CTA em Farms | orquestrador | `done` |
| O-G | Cerca: ajustes de toque/uso real no `GeofenceEditor` (localizacao, zoom, instrucoes) | orquestrador | `done` |
| O-A | Console: secao "Pedidos de acesso" em `src/pages/Admin.tsx` + nav ancorada (B1) | orquestrador | `done` |
| O-V | Verificacao: typecheck/lint/build/test, migracao no Oracle dev, revisao adversarial, smoke E2E real | orquestrador + agents | `done` |
| O-D | Docs: ADR-0006, este roadmap, `map.md`, memoria Obsidian, registro de sessao | orquestrador | `in_progress` |

## 4. Gates

1. `cd server && bun run typecheck && bun run test` verdes; raiz `bun run typecheck`, `bun run lint`, `bun run build`.
2. Migracao aplicada no Oracle dev (`.env.local` / MCP) com marcador em `FR_SCHEMA_MIGRATIONS`.
3. Revisao adversarial (agent dedicado) sobre o diff: escopo/tenant, idempotencia, seguranca do claim,
   ausencia de segredos, copy pt-BR.
4. Nada de commit/push sem ordem explicita do dono.

## 5. Decisoes de execucao

- Cerca e passo nao bloqueante (ADR-0006 §4): fazenda sem poligono e valida; a UI mostra "cerca pendente".
- Claim de papel nunca e escrito pelo cliente; o console aprova e o webhook/mirror absorvem.
- `POST /api/farms` e `POST /api/equipment` continuam intocados: o onboarding so destrava o caminho que ja existe.
- **E-mail opcional (v11)**: a instancia Clerk de dev nao tem identificador de e-mail habilitado; o
  backfill do espelho e o webhook passam a aceitar usuario sem e-mail (NULL no banco, sem colisao no UNIQUE).
- **Bootstrap serializado** por `SELECT ... FOR UPDATE` em `FR_USERS`: duas abas concorrentes nao criam
  duas orgs FARM.
- **Decide persiste antes do Clerk**: APPROVE × REJECT concorrentes tem um vencedor unico; falha do Clerk
  reverte a decisao e o espelho para PENDING (retry seguro).
- **Bug sistemico corrigido no caminho**: `withOracleTransaction` nao forcava `OUT_FORMAT_OBJECT`; os
  SELECTs do store liam linhas como array e `cell()` devolvia `undefined` silenciosamente (versao de
  geofence, revogacao de selo, monotonicidade de horimetro, dedupe de alerta e o novo lock). Corrigido no
  wrapper com teste de regressao.

## 6. Evidencias de verificacao (2026-09-15)

- **Suite server**: 40 arquivos / 328 testes verdes; `bun run typecheck` limpo no server e na raiz.
- **Frontend**: `bun run typecheck`, `bunx oxlint src` e `bun run build` limpos.
- **Migracoes Oracle dev**: v9 (CNPJ nullable), v10 (`FR_ROLE_REQUESTS`) e v11 (EMAIL nullable) aplicadas;
  reexecucao reporta "migrations ja up-to-date" (idempotencia provada).
- **Smoke E2E real** (`tmp/onboarding-smoke/smoke.mjs`, Clerk Backend API + Oracle dev, 17/17 PASS):
  status NEEDS_ROLE -> bootstrap 201 -> replay 200 mesma org -> fazenda -> cerca v1 -> cerca v2 ->
  equipamento -> READY; segundo usuario pede papel (201/replay 200) -> AWAITING -> admin lista e aprova ->
  status READY FIELD_OPERATOR. Sessoes e usuarios descartaveis removidos do Clerk ao final.
- **Revisao adversarial** (deepseek-v4-pro): 2 achados ALTOS corrigidos (corrida do bootstrap e ordem
  Clerk/transacao no decide), 1 MEDIO corrigido (loop de metadata defasada com fallback de recarga cheia
  + token com claim novo), 2 BAIXO corrigidos (contrato do DTO de decisao, e-mail nulo no console) e
  1 NIT (aria-live dos vertices). Sem achado critico aberto.
- **Pendencia honesta**: validacao visual autenticada no navegador (desktop/mobile) nao foi executada
  nesta sessao; a UI foi validada por typecheck/build e pelos contratos consumidos no smoke. O host de
  preview/WSL nao estava disponivel para o fluxo Clerk completo.
