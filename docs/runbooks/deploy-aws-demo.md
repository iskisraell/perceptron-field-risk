# Runbook — Deploy AWS demo (EC2 + S3)

Fluxo mínimo e seguro para colocar a demo no ar numa EC2 com as credenciais temporárias do
**AWS Student Lab**. Nada de segredo vai para o Git: `deploy/.env.demo` e as credenciais AWS
ficam só no host/EC2.

- Escopo: demo FIAP (Sprint 4). Não é produção: `NODE_ENV=demo`, sem auto-selo, sem CloudFront.
- Tempo estimado: 30–45 min (fora o tempo do Lab expirar).
- Pré-requisitos no host: Docker + Docker Compose, AWS CLI v2, `scp`, uma chave SSH da EC2
  (`*.pem`, nunca versionada) e a branch/revisão já buildável.
- Arquivos usados: `docker-compose.aws.yml`, `deploy/Dockerfile.api`, `deploy/Dockerfile.web`,
  `deploy/nginx.conf`, `deploy/.env.demo.example` (base para o `.env.demo` real).

> Segurança: **nunca** commite `deploy/.env.demo`, `*.pem`, `sompo-creds.txt`, `sompo-ssh.txt`
> nem as credenciais temporárias. O `.gitignore` já cobre `.env.*` e `server/.dev-storage/`.

---

## 0. Pré-voo (host)

```powershell
# Na raiz do repo
git rev-parse --short HEAD          # anote a revisão que será publicada
docker version
docker compose version
aws --version
```

Ponto de verificação: os três comandos respondem sem erro.

---

## 1. Renovar as credenciais do AWS Student Lab

As credenciais do Lab são **temporárias** (têm `AWS_SESSION_TOKEN`) e expiram. Sintoma de
credencial vencida: `ExpiredToken` / `ExpiredTokenException` na AWS CLI ou no SDK do backend.

1. No console do AWS Academy, clique em **Start Lab** e espere o indicador ficar verde.
2. **AWS Details → AWS CLI**: copie os três valores temporários:
   - `AWS_ACCESS_KEY_ID`
   - `AWS_SECRET_ACCESS_KEY`
   - `AWS_SESSION_TOKEN`
3. Configure um perfil local (não edite o `default` se não quiser):

```powershell
aws configure --profile sompo-lab
# AWS Access Key ID: <cole AWS_ACCESS_KEY_ID>
# AWS Secret Access Key: <cole AWS_SECRET_ACCESS_KEY>
# Default region name: us-east-1        (ou a região do Lab)
# Default output format: json
```

O `AWS_SESSION_TOKEN` **não** é pedido pelo `aws configure`; exporte-o na sessão ou escreva
manualmente no `~/.aws/credentials`:

```ini
[sompo-lab]
aws_access_key_id = ASIA...
aws_secret_access_key = ...
aws_session_token = ...
region = us-east-1
```

4. Valide:

```powershell
$env:AWS_PROFILE = "sompo-lab"
aws sts get-caller-identity
aws s3 ls
```

Ponto de verificação: `get-caller-identity` devolve `Arn` da role do Lab e `aws s3 ls` não dá
`AccessDenied`. Se `s3 ls` falhar por permissão, a role do Lab não tem S3 — pare e use a demo
com storage local (seção 5, variante B).

> As credenciais expiram em poucas horas. Se cair no meio do fluxo, repita a seção 1 e suba
> as envs de novo (`docker compose up -d` reaplica o `env_file`).

### Credencial até o container `api`

O `S3StorageClient` usa a **default provider chain** do SDK. Há dois caminhos válidos:

1. **Instance profile do Lab (preferido na EC2):** se a instância tiver `LabRole`/instance
   profile, o SDK pega as credenciais pelo IMDS automaticamente — não coloque chaves no
   `env_file`.
2. **Credenciais temporárias no `deploy/.env.demo`:** se não houver instance profile, descomente
   e preencha `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` e `AWS_SESSION_TOKEN` (os três vêm
   do AWS Details). O `env_file` já entrega essas variáveis ao container. Elas expiram junto
   com o Lab; nunca commite esse arquivo.

---

## 2. Preparar `deploy/.env.demo` (somente no host)

```powershell
Copy-Item deploy/.env.demo.example deploy/.env.demo
notepad deploy/.env.demo
```

Preencha:

| Variável | Valor |
|---|---|
| `ORACLE_USER` / `ORACLE_PASSWORD` / `ORACLE_CONNECT_STRING` | credenciais Oracle FIAP |
| `CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` / `CLERK_WEBHOOK_SIGNING_SECRET` | do dashboard Clerk |
| `GEMINI_API_KEY` | chave do Gemini |
| `FRONTEND_ORIGIN` | `http://<IP_PUBLICO_DA_EC2>` |
| `DEV_STORAGE_BASE_URL` | `http://<IP_PUBLICO_DA_EC2>` |
| `AWS_REGION` | região do bucket (ex.: `us-east-1`) |
| `S3_BUCKET` | nome do bucket privado (seção 3) |
| `EVIDENCE_WORKER_ENABLED` | `1` (liga a fila in-process; sem ele o confirm processa inline) |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` / `AWS_SESSION_TOKEN` | opcional: só se a EC2 **não** tiver instance profile/LabRole; vêm do AWS Details e expiram com o Lab |

Confirme que `NODE_ENV=demo`. Não coloque valores entre aspas. A `VITE_CLERK_PUBLISHABLE_KEY`
não vai neste arquivo: ela é build arg do host (seção 4).

Ponto de verificação:

```powershell
node -e "const fs=require('fs');const t=fs.readFileSync('deploy/.env.demo','utf8');const need=['ORACLE_USER','ORACLE_PASSWORD','ORACLE_CONNECT_STRING','CLERK_PUBLISHABLE_KEY','CLERK_SECRET_KEY','GEMINI_API_KEY'];for(const k of need){if(!new RegExp('^'+k+'=.+','m').test(t))throw new Error('faltando '+k)}console.log('env.demo ok')"
```

> Para a variante A (S3 real), confirme também que `AWS_REGION` e `S3_BUCKET` estão preenchidos
> e descomentados. Para a variante B, mantenha os dois comentados/vazios.

---

## 3. Bucket S3 privado + CORS

O app faz **PUT direto** do browser para o bucket, então o CORS precisa liberar o origin do app.

```powershell
$Bucket = "<nome-unico-do-bucket>"     # ex.: sompo-field-risk-demo-<iniciais>
$Region = "us-east-1"
$Origin = "http://<IP_PUBLICO_DA_EC2>"

# Criar bucket privado
# us-east-1: NÃO passe --create-bucket-configuration
aws s3api create-bucket --bucket $Bucket --region $Region

# Bloquear qualquer acesso público
aws s3api put-public-access-block --bucket $Bucket `
  --public-access-block-configuration "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"

# CORS: o PUT pré-assinado vem do browser no origin do app
$cors = @"
{
  "CORSRules": [
    {
      "AllowedOrigins": ["$Origin"],
      "AllowedMethods": ["PUT", "GET", "HEAD"],
      "AllowedHeaders": ["*"],
      "ExposeHeaders": ["ETag"],
      "MaxAgeSeconds": 3000
    }
  ]
}
"@
$cors | Out-File -Encoding ascii cors.json
aws s3api put-bucket-cors --bucket $Bucket --cors-configuration file://cors.json

# Verificações
aws s3api get-public-access-block --bucket $Bucket
aws s3api get-bucket-cors --bucket $Bucket
Remove-Item cors.json
```

Para região diferente de `us-east-1`, crie com:

```powershell
aws s3api create-bucket --bucket $Bucket --region $Region `
  --create-bucket-configuration LocationConstraint=$Region
```

Ponto de verificação: `get-public-access-block` mostra os quatro flags `true`; `get-bucket-cors`
devolve o origin do app.

---

## 4. Build das imagens (host)

```powershell
# A chave Clerk entra como build arg do Dockerfile.web — precisa estar no ambiente do HOST.
$env:VITE_CLERK_PUBLISHABLE_KEY = "<publishable-key-do-Clerk>"

docker compose -f docker-compose.aws.yml build
```

Ponto de verificação: `api` e `web` construídos; o `api` roda `bun run build` no `server` e o
`web` recebeu a `VITE_CLERK_PUBLISHABLE_KEY` do host. Se a variável estiver vazia, o bundle
sobe sem Clerk e o login quebra.

Opcional, antes de subir: validar a composição sem iniciar nada.

```powershell
docker compose -f docker-compose.aws.yml config
```

---

## 5. Enviar para a EC2 e subir

### Variante A — build no host + `docker save` / `scp` / `docker load`

```powershell
$Key       = "C:\caminho\labsuser.pem"
$Host      = "ec2-user@<IP_PUBLICO_DA_EC2>"
$RemoteDir = "/home/ec2-user/sompo-perceptron-v2"
$Tag       = (Get-Date -Format "yyyyMMdd-HHmmss")

# Salvar as DUAS imagens num único arquivo
$Api = (docker compose -f docker-compose.aws.yml config --images)[0].Trim()
$Web = (docker compose -f docker-compose.aws.yml config --images)[1].Trim()
docker save $Api $Web -o "sompo-images-$Tag.tar"

# Preparar o diretório e copiar imagens + composição + env (env só para o host da EC2)
ssh -i $Key $Host "mkdir -p $RemoteDir/deploy"
scp -i $Key "sompo-images-$Tag.tar" "docker-compose.aws.yml" "${Host}:$RemoteDir/"
scp -i $Key "deploy/.env.demo" "${Host}:$RemoteDir/deploy/.env.demo"

# Na EC2: carregar as imagens e subir
ssh -i $Key $Host @"
cd $RemoteDir &&
docker load -i sompo-images-$Tag.tar &&
docker compose -f docker-compose.aws.yml up -d &&
docker compose -f docker-compose.aws.yml ps
"@

# Limpeza local
Remove-Item "sompo-images-$Tag.tar"
```

> O `env_file` é resolvido **relativo ao `docker-compose.aws.yml`**, então o `deploy/.env.demo`
> precisa ficar em `$RemoteDir/deploy/.env.demo`. O script `scripts/aws-demo-deploy.ps1` faz
> exatamente esse fluxo (com `-Up` opcional).

### Variante B — sem S3 real (storage local na EC2)

Se a role do Lab não permitir S3, deixe `S3_BUCKET` e `AWS_REGION` **vazios** em
`deploy/.env.demo`. Com `NODE_ENV=demo`, o backend cai no `LocalDevStorageClient`, grava em
`/app/dist/.dev-storage` no container e serve por `/dev-storage` (nginx já faz proxy). O
volume do `docker-compose.aws.yml` monta o host `./server/.dev-storage` em leitura/escrita,
porque o worker grava os bytes da foto nesse diretório; assim as fotos persistem se o host
tiver o diretório. Sem o volume, o container grava no próprio filesystem (efêmero).

Ponto de verificação:

```powershell
ssh -i $Key $Host "cd ~/sompo-perceptron-v2 && docker compose -f docker-compose.aws.yml ps"
```

Ambos os serviços `api` e `web` devem estar `running`/`Up`.

---

## 6. Validar a demo

```powershell
$Base = "http://<IP_PUBLICO_DA_EC2>"

# App responde
curl.exe -s -o NUL -w "%{http_code}\n" "$Base/"

# API viva
curl.exe -s "$Base/api/health"
# esperado: {"ok":true,"service":"sompo-field-risk-api",...}

# Oracle acessível (schema FR_*)
curl.exe -s "$Base/api/health/oracle"
# esperado: {"oracle":"ok","appSchemaTables":32,"telemetrySchemaReachable":true,...}
# se vier {"oracle":"disabled"} => credenciais Oracle ausentes no env.demo
```

### Fluxo de foto (sign-upload → PUT direto → confirm)

O PUT vai direto ao S3; o `confirm` fecha o guardião de fatos (magic bytes, sha256, phash).

1. No navegador, faça login de produtor e abra o wizard de vistoria em `http://<IP>/`.
2. Envie as 3 fotos e conclua a vistoria. Depois confira a foto no detalhe/dossiê.
3. Para inspecionar a API manualmente (precisa do token Clerk do usuário logado):

```bash
# 1) assinar o upload
curl -s -X POST "$Base/api/evidence/sign-upload" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"contentType":"image/jpeg","sizeBytes":123456,"slot":"LATERAL_VIEW"}'
# devolve s3Key/uploadId/url (presigned PUT) e o header exigido

# 2) PUT direto na URL devolvida (sem passar bytes pela API)
curl -s -X PUT --upload-file ./foto.jpg -H "Content-Type: image/jpeg" "<presigned_url>"

# 3) confirmar (recomputa sha256, valida magic bytes, tamanho e phash)
curl -s -X POST "$Base/api/evidence/confirm" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"uploadId":"<uploadId>","sha256":"<sha256>","sizeBytes":123456}'
# esperado: status QUEUED -> DONE e registro em FR_EVIDENCE_ASSETS
```

Ponto de verificação com S3 real: o objeto aparece no bucket.

```powershell
aws s3 ls "s3://$Bucket" --recursive
```

Ponto de verificação sem S3 (variante B): a foto é servida por `/dev-storage/...` e o
`docker-compose.aws.yml` mantém o volume em `./server/.dev-storage`.

---

## 7. Logs e diagnóstico rápido

```powershell
ssh -i $Key $Host "cd ~/sompo-perceptron-v2 && docker compose -f docker-compose.aws.yml logs --tail=100 api"
ssh -i $Key $Host "cd ~/sompo-perceptron-v2 && docker compose -f docker-compose.aws.yml logs --tail=100 web"
```

| Sintoma | Causa provável | Correção |
|---|---|---|
| `ExpiredToken` nos logs | credenciais do Lab expiraram | repetir a seção 1 e `up -d` |
| `/api/health/oracle` = `disabled` | `ORACLE_*` vazias no `env.demo` | preencher e `up -d` |
| Foto não carrega | CORS do bucket sem o origin, ou `S3_BUCKET`/`AWS_REGION` vazios | seção 3 / variante B |
| PUT retorna 403 | presigned URL expirada (TTL ~5 min) | reenviar; o front re-assina sozinho |
| Web 502 em `/api` | container `api` caiu | ver logs do `api` |

---

## 8. Cleanup (fim da demo)

Remova os recursos temporários para não consumir o Lab:

```powershell
# Na EC2
ssh -i $Key $Host "cd ~/sompo-perceptron-v2 && docker compose -f docker-compose.aws.yml down -v"

# Bucket (esvaziar antes de remover) — só se criado para a demo
aws s3 rm "s3://$Bucket" --recursive
aws s3api delete-bucket --bucket $Bucket --region $Region

# Encerrar a EC2 pelo console do AWS Academy (Stop/End Lab)
```

Ponto de verificação: `aws s3 ls` não lista mais o bucket e a EC2 está parada no console.

---

## Pendências conhecidas

- A validação ponta a ponta com **S3 real** depende de credenciais válidas do Lab; sem elas, só
  a variante B (storage local) roda.
- CloudFront/`CLOUDFRONT_*` ainda não está implementado; o S3 serve via presigned URLs.
- O CI (`.github/workflows/ci.yml`) é qualidade apenas e **não** faz deploy — o deploy é este
  runbook, manual.

---

## Registro do deploy real — 2026-09-14 (conta 767280176506)

Execução real na instância do Lab (AWS Academy), **com S3 ligado**. Server como receita verificada.

### Ambiente verificado

- EC2 `i-08a0537fbe5263d61` (`sompo-sprint3-demo`), `t3.micro`, Amazon Linux 2023, Docker 25.0.14.
- `HttpPutResponseHopLimit = 2` no IMDS → **o container alcança o metadata service** e assume o
  `LabInstanceProfile`/`LabRole` sem `AWS_ACCESS_KEY_ID` no env. Confira com
  `aws ec2 describe-instances --query 'Reservations[0].Instances[0].MetadataOptions'`.
- Security group `sompo-demo-sg`: TCP 80, 22 e 5432.
- Bucket privado reutilizado: `sompo-demo-assets-767280176506-20260901` (us-east-1), Public Access
  Block ligado e CORS `PUT/GET/HEAD` para o origin exato do app.

### Passo a passo que funcionou

1. Instalar o plugin do compose na EC2 (o AL2023 traz só o binário `docker`):
   `sudo curl -sSL -o /usr/libexec/docker/cli-plugins/docker-compose https://github.com/docker/compose/releases/download/v2.32.4/docker-compose-linux-x86_64` + `chmod +x`.
2. Build **local**: a `t3.micro` tem ~900 MB de RAM, então um `vite build` lá dentro é risco de OOM.
3. `scp` do tar + `docker load -i` na EC2.
4. `docker compose up -d` com:
   - `api`: imagem `sompo-api:demo`, `env_file: deploy/.env.demo`, volume
     `/home/ec2-user/sompo/.dev-storage:/app/dist/.dev-storage` (compatibilidade com as 313
     evidências antigas do Sprint 3 — com `S3_BUCKET` definido, novas fotos vão para o S3).
   - `web`: imagem `sompo-web:demo`, porta `80:80`.
5. Validar `/api/health`, `/api/health/oracle` e o ciclo E2E de foto abaixo.

### Pegadinhas encontradas (todas reais, custaram tempo)

- **`docker save` do Docker Desktop 29 não serve para o Docker 25 da EC2.** O snapshotter
  `containerd` grava um arquivo misto (OCI `index.json` + `blobs/` + `manifest.json`) e o
  `docker load` antigo quebra com
  `open /var/lib/docker/tmp/docker-import-*/repositories: no such file or directory`.
  Solução: exportar no formato clássico com
  `docker buildx build --provenance=false --output type=docker,dest=app.tar -t <tag> -f <dockerfile> .`
  e carregar **um tar por imagem** (não empacotar dois tars dentro de um único `.tar.gz`).
- **Nunca use `sed "s/$//"` para normalizar CRLF.** Neste sed `` casa com um `r` literal:
  `img/api-docker.tar` virou `img/api-docker.ta`. Use `tr -d '\015'` ou envie o arquivo já em LF.
- **`FRONTEND_ORIGIN` precisa ser exatamente o origin do browser** (`http://<IP>`, sem `:80` e sem
  barra final), senão o CORS do Express não devolve `Access-Control-Allow-Origin`.
- **A publishable key do Clerk é build-arg do front**, não vem do `env_file`. Depois do build,
  confirme no bundle:
  `docker run --rm --entrypoint sh sompo-web:demo -c "grep -l pk_test /usr/share/nginx/html/assets/*.js"`.
- **Não misture `AWS_ACCESS_KEY_ID`/`AWS_SESSION_TOKEN` no env com instance profile**: credencial de
  ambiente tem precedência sobre o IMDS e expira junto com o Lab.

### E2E autenticado sem digitar senha (resolve o bloqueio de sessão)

O `requireRole` lê `sessionClaims.public_metadata.role`. Para validar rota autenticada sem
interação humana, gere a sessão pela Backend API do Clerk:

```bash
# 1) achar um usuário com a role (ex.: RURAL_USER)
curl -s "https://api.clerk.com/v1/users?limit=20" -H "Authorization: Bearer $CLERK_SECRET_KEY"
# 2) criar sessão + session token
curl -s -X POST https://api.clerk.com/v1/sessions -H "Authorization: Bearer $CLERK_SECRET_KEY" \
  -H 'Content-Type: application/json' -d '{"user_id":"user_..."}'
curl -s -X POST https://api.clerk.com/v1/sessions/<sess_id>/tokens -H "Authorization: Bearer $CLERK_SECRET_KEY" \
  -H 'Content-Type: application/json' -d '{"expires_in_seconds":900}'
# 3) usar o jwt como Bearer nas rotas /api/evidence/*
# 4) revogar ao final
curl -s -X POST https://api.clerk.com/v1/sessions/<sess_id>/revoke -H "Authorization: Bearer $CLERK_SECRET_KEY"
```

### Evidência do ciclo de foto (2026-09-14)

- `sign-upload` → 201, `s3Key = evidence/01a0a100-5853-7877-b8db-04f4732eff6f.jpeg`, `expiresInSeconds = 300`.
- `PUT` direto no `presignedUrl` → **200** (valida CORS do bucket + assinatura do `Content-Type`).
- `confirm` → 200 com `phash` calculado, status `QUEUED` → **`DONE`** pelo worker in-process.
- `GET /api/evidence/:id/signed-url` → URL do bucket; `GET` devolveu os **mesmos 22.289 bytes**.
- `aws s3api head-object` → `22289` bytes, `Content-Type: image/jpeg`.
- O arquivo **não** apareceu em `/home/ec2-user/sompo/.dev-storage/evidence/` → o caminho usado foi o S3 real.
