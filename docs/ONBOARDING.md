# Onboarding do Sompo Field Risk

Este projeto é **Oracle First** (ADR-0005): o app lê e escreve o domínio no schema `FR_*` do Oracle. O runtime é Oracle-only desde a S9 — não há banco relacional local no caminho do app.

O modo `oracle` é o único caminho: desenvolvimento e produção escrevem nas tabelas `FR_*` do Oracle.

## 1. Pré-requisitos

- Git;
- Bun;
- acesso ao ambiente Clerk de desenvolvimento do projeto;
- credenciais Oracle somente para quem foi autorizado a validar o cutover.

O clone usa duas instalações de dependências porque a raiz e `server/` são pacotes independentes:

```powershell
git clone <URL_DO_REPOSITORIO>
Set-Location sompo-perceptron-v2
bun install
Set-Location server
bun install
Set-Location ..
```

## 2. Variáveis locais

Crie o arquivo ignorado pelo Git:

```powershell
Copy-Item .env.example .env.local
```

Preencha os valores do ambiente de desenvolvimento:

| Variável | Onde é usada |
|---|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | Frontend; chave pública da mesma instância Clerk usada pelo time |
| `CLERK_PUBLISHABLE_KEY` | Backend; pode repetir a publicável quando necessário |
| `CLERK_SECRET_KEY` | Backend; segredo obtido pelo responsável pelo Clerk, nunca vai para o frontend |
| `CLERK_WEBHOOK_SIGNING_SECRET` | Backend; valida o webhook que sincroniza usuários |
| `VITE_API_BASE_URL` | URL da API, normalmente `http://localhost:4000` |
| `FRONTEND_ORIGIN` | Origin exata do Vite, normalmente `http://localhost:5173` |
| `APP_DB_PROVIDER` | `oracle` (default, Oracle-only desde a S9); o runtime não usa mais Postgres |

Não copie `.env.local` para o Git, para o chat ou para um PR. Se o Vite escolher outra porta porque `5173` está ocupada, atualize `FRONTEND_ORIGIN` para a origin exibida no terminal e reinicie a API.

## 3. Oracle: credenciais e verificação

O runtime é Oracle-only desde a S9. Preencha no `.env.local`:

| Variável | Onde é usada |
|---|---|
| `ORACLE_USER` | Usuário com acesso ao schema `FR_*`; fornecido pelo responsável pelo banco |
| `ORACLE_PASSWORD` | Senha do usuário Oracle |
| `ORACLE_CONNECT_STRING` | Connect string do ambiente Oracle autorizado |

Confira a versão de migration, a conectividade e o schema do app:

```powershell
bun run --cwd server db:oracle:versions
bun run --cwd server db:oracle:check
bun run --cwd server db:oracle:app-check
```

Um usuário novo é sincronizado em `FR_USERS` pelo webhook `POST /api/webhooks/clerk` (exige `CLERK_WEBHOOK_SIGNING_SECRET` e uma URL HTTPS alcançável pelo Clerk) e precisa de membership/assignment que determine seu escopo. Para uma sessão Clerk real enxergar os dados demo, defina `DEMO_CLERK_ID` ou `DEMO_REVIEWER_CLERK_ID` no `.env.local` conforme o papel. Ter uma conta Clerk válida, sozinho, não concede acesso aos dados Oracle.

## 4. Oracle First: caminho de desenvolvimento

O modo Oracle lê e escreve as tabelas `FR_*` do schema de produto e mantém a telemetria legada separada e read-only. As mutações não portadas ainda respondem `409`; a portabilidade avança nas slices S1. Não execute migrações contra o schema compartilhado sem autorização do responsável.

O responsável autorizado fornece as variáveis por um gerenciador seguro, somente no processo local:

```powershell
$env:APP_DB_PROVIDER = 'oracle'
$env:ORACLE_USER = '<usuario fornecido pelo responsável>'
$env:ORACLE_PASSWORD = '<senha fornecida pelo responsável>'
$env:ORACLE_CONNECT_STRING = '<connect-string fornecido pelo responsável>'
bun run --cwd server db:oracle:check
bun run --cwd server db:oracle:app-check
```

A migração `db:oracle:migrate` é uma operação de cutover e fica restrita ao responsável pelo banco. As migrações versionadas incrementais do schema (ex.: `FR_USERS_ROLE_CK` com `FIELD_OPERATOR`, ADR-0005) rodam com `db:oracle:versions` — idempotentes, registradas em `FR_SCHEMA_MIGRATIONS`. No estado atual, as leituras de fazendas, frota, histórico, detalhe, evidências autorizadas, reviewer, admin e analytics usam Oracle; as mutações portadas (webhook Clerk, revogação de selo, dossiê, admin) escrevem em `FR_*` no modo oracle.

Além das chaves do banco, um usuário novo precisa ser provisionado em `FR_USERS`, com membership/assignment que determine seu escopo. Ter uma conta Clerk válida, sozinho, não concede acesso aos dados Oracle.

## 5. Subir a aplicação

Em dois terminais, na raiz:

```powershell
bun run dev
```

```powershell
bun run dev:server
```

Verifique a API:

```powershell
curl.exe -i http://localhost:4000/api/health
```

`200` em `/api/health` confirma que a API está viva. `401` em uma rota protegida sem Bearer é esperado. O navegador deve obter o JWT via `useAuth().getToken()`; o frontend não persiste nem monta JWT manualmente.

## 6. Quando aparecer “JWT ausente, inválido ou expirado”

1. confirme que `VITE_CLERK_PUBLISHABLE_KEY` e `CLERK_SECRET_KEY` pertencem ao mesmo instance Clerk;
2. reinicie a API depois de alterar `.env.local`;
3. reinicie/recarregue o frontend para ele reler a chave `VITE_*`;
4. faça logout/login novamente se a sessão antiga foi criada com outra instância;
5. confira `FRONTEND_ORIGIN` e a origin real do navegador;
6. confirme que o usuário foi sincronizado no banco e recebeu escopo.

Não resolva o erro removendo o header `Authorization`, aceitando qualquer JWT ou abrindo CORS para `*`. Isso apenas esconderia o problema e quebraria a regra de escopo por usuário.

## 7. Gates antes de abrir um PR

```powershell
bun run typecheck
bun run lint
bun run build
bun run --cwd server typecheck
bun run --cwd server test
git diff --check
```

Se a alteração tocar Oracle, acrescente `db:oracle:check` e `db:oracle:app-check` no ambiente autorizado. Nunca inclua saída contendo senha, token, JWT ou arquivo `.env.local` no PR.
