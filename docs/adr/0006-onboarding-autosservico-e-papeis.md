# ADR-0006 — Onboarding autosserviço do produtor e escolha de papel

- **Status:** aceito
- **Data:** 2026-09-15
- **Supersede parcialmente:** decisão "Topologia de tenants (S16)" — o trecho que dizia **auto-serviço pós-v1**.
- **Relacionado:** ADR-0005 (Oracle First), `docs/wayfinder/map.md` §5 atores.

## Contexto

Hoje o cadastro não fecha o loop. Quem entra por `SignUpButton` na Landing vira
`RURAL_USER` por default (`server/src/routes/webhooks.ts:26`), mas **não tem
organização**. As orgs `FARM`/`COOPERATIVA` nascem no console interno
(`DATA_ADMIN_DEMO`) — decisão da S16, que deixou o auto-serviço "pós-v1".

A consequência é um beco sem saída verificado no código:

1. `resolveContext` monta `ctx.orgIds = []` e `ctx.farmIds = []`
   (`server/src/middleware/resolveContext.ts:77`).
2. `POST /api/farms` chama `resolveUserFarmOrg` e lança
   `scopeForbidden` (`server/src/routes/farms.ts:37`).
3. `/farms` e `/dashboard` renderizam vazio permanente.

Ou seja: o produtor não consegue criar a primeira fazenda, e sem fazenda não há
equipamento, vistoria, score, selo nem dossiê. O produto inteiro fica atrás de um
cadastro manual que só a Sompo pode fazer.

## Decisão

### 1. Auto-serviço da organização do produtor

`POST /api/onboarding/bootstrap` cria, de forma **idempotente** e em uma única
transação, a organização `FARM` do produtor e a membership `OWNER`/`ACTIVE` dele.
Chamar duas vezes devolve a mesma org (200), nunca duplica.

Isso substitui a premissa "auto-serviço pós-v1" da S16. A criação de orgs
`COOPERATIVA` e de clientes corporativos **continua** no console Sompo: o que passa
a ser autosserviço é apenas a conta do produtor rural pessoa física.

### 2. `FR_ORGANIZATIONS.CNPJ` passa a aceitar nulo

O DDL atual tem `CNPJ VARCHAR2(40) NOT NULL UNIQUE`
(`server/db/oracle/schema.ts:43`). Produtor rural frequentemente é **pessoa física
(CPF)** e o onboarding não pode exigir CNPJ. A migração remove o `NOT NULL` e
mantém o `UNIQUE` (no Oracle, múltiplos `NULL` convivem sob UNIQUE).

Preencher CNPJ sintético (`AUTO-<uuid>`) foi **rejeitado**: inventaria documento
fiscal em campo que a Sompo depois leria como verdade.

### 3. Gate de onboarding dirigido por status do servidor

`GET /api/onboarding/status` é a única fonte de verdade sobre "estou onboardado?".
O cliente **não** infere isso de lista vazia: uma lista vazia pode ser escopo, erro
ou filtro. O status considera onboardado quando existe org `FARM` com membership
`OWNER`/`ADMIN` ativa **e** pelo menos uma fazenda.

### 4. A cerca operacional é passo de primeira classe, não bloqueante

O desenho da cerca é um passo dedicado do fluxo, com mapa satélite e alvo de toque
confortável no mobile. Ele **pode** ser pulado: uma fazenda sem cerca continua
válida, mas aparece como *cerca pendente* — porque sem polígono a avaliação de
posição devolve `insideFence: null` e o alerta `GEOFENCE` não dispara.

### 5. Escolha de papel com aprovação humana

Na primeira entrada, o usuário escolhe quem é. Apenas **"produtor rural"** é
autosserviço. Os demais papéis (`FIELD_OPERATOR`, `SOMPO_REVIEWER`,
`DATA_ADMIN_DEMO`) viram um **pedido de papel** (`FR_ROLE_REQUESTS`, `PENDING`) e o
usuário vê "aguardando aprovação". O console `DATA_ADMIN_DEMO` ganha a fila de
aprovação; aprovar grava `public_metadata.role` no Clerk via
`clerkClient.users.updateUserMetadata` e espelha em `FR_USERS`.

O papel **nunca** é autoatribuído pelo cliente: o claim é escrito server-side.

## Consequências

- `POST /api/farms` e `POST /api/equipment` passam a funcionar para qualquer
  produtor que complete o onboarding, sem tocar nas regras de escopo existentes.
- A migração de `CNPJ` é aditiva e reversível (voltar o `NOT NULL` exigiria
  backfill, então na prática é de mão única — aceito, porque o domínio é esse).
- Passa a existir superfície de aprovação de papel: mais um estado para o admin
  e mais um webhook (mudança de metadata) para o espelho absorver.
- O onboarding vira a peça de demonstração: ele narra o produto (vistoria guiada →
  perfil do equipamento → Selo → Dossiê) enquanto já coloca dados reais no banco.

## Alternativas rejeitadas

- **Semear fazenda demo para todo signup**: mascara o problema e ensina o produtor
  a operar dados que não são dele. Rejeitado.
- **Criar a org no `user.created` do webhook**: o webhook não conhece consentimento
  nem intenção; além disso rodaria em todo signup, inclusive de quem nunca abrirá o
  app. A criação fica onde há intenção explícita.
- **Fazer o onboarding só no cliente**: não destrava nada, porque o 403 é no
  servidor.
