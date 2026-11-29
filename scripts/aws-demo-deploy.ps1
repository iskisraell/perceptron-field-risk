#requires -Version 5.1
<#
.SYNOPSIS
  Empacota as imagens da demo (api + web) e envia para uma EC2 via scp, carregando-as
  com `docker load`. Passo manual do runbook docs/runbooks/deploy-aws-demo.md.

.DESCRIPTION
  Fluxo:
    1. valida parâmetros, Docker, repo, deploy/.env.demo e a chave Clerk do build;
    2. docker compose -f docker-compose.aws.yml build;
    3. docker save das imagens e compactação com tar/gzip (ou .tar puro, se indisponível);
    4. scp do arquivo, do docker-compose.aws.yml e de deploy/.env.demo para $RemoteDir;
    5. na EC2: docker load -i e, com -Up, docker compose up -d.

  Nenhum segredo é lido, impresso ou embutido. O deploy/.env.demo é copiado como está e
  deve existir apenas no host (nunca versionado).

  Observação: o parâmetro pedido é -Host, mas `$Host` é uma variável somente-leitura do
  PowerShell; por isso o parâmetro real é `-RemoteHost` com o alias `-Host`, que aceita as
  duas grafias.

.EXAMPLE
  ./scripts/aws-demo-deploy.ps1 -Host ec2-user@203.0.113.10 -KeyPath C:\keys\labsuser.pem `
    -RemoteDir /home/ec2-user/sompo-perceptron-v2 -Up
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [Alias('Host')]
  [ValidatePattern('^[A-Za-z0-9._-]+(@[A-Za-z0-9._-]+)?$')]
  [string]$RemoteHost,

  [Parameter(Mandatory = $true)]
  [ValidateScript({ Test-Path -LiteralPath $_ -PathType Leaf })]
  [string]$KeyPath,

  [Parameter(Mandatory = $false)]
  [ValidatePattern('^/[^\s]*$')]
  [string]$RemoteDir = '/home/ec2-user/sompo-perceptron-v2',

  [Parameter(Mandatory = $false)]
  [string]$ComposeFile = 'docker-compose.aws.yml',

  [Parameter(Mandatory = $false)]
  [switch]$Up
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Write-Step([string]$Message) { Write-Host "==> $Message" -ForegroundColor Cyan }
function Fail([string]$Message) { throw "[aws-demo-deploy] $Message" }

# --- 1. Validação de pré-requisitos ---------------------------------------------------------
Write-Step 'Validando pré-requisitos'

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail 'docker não encontrado no PATH.' }
if (-not (Get-Command scp -ErrorAction SilentlyContinue)) { Fail 'scp não encontrado no PATH.' }

# Raiz do repo = diretório acima de scripts/
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Plain = $null
$Archive = $null
Push-Location $RepoRoot
try {
  if (-not (Test-Path -LiteralPath $ComposeFile -PathType Leaf)) {
    Fail "arquivo de composição '$ComposeFile' não encontrado em $RepoRoot."
  }

  $EnvDemo = Join-Path $RepoRoot 'deploy/.env.demo'
  if (-not (Test-Path -LiteralPath $EnvDemo -PathType Leaf)) {
    Fail "deploy/.env.demo não encontrado. Copie deploy/.env.demo.example e preencha antes de rodar."
  }

  # O Dockerfile.web recebe a chave via build arg do HOST (não pelo env_file).
  # Sem ela o bundle sobe sem Clerk e o login quebra na EC2.
  if (-not $env:VITE_CLERK_PUBLISHABLE_KEY) {
    Fail 'VITE_CLERK_PUBLISHABLE_KEY não definida no host. Exporte a publishable key antes do build.'
  }

  $KeyFull = (Resolve-Path -LiteralPath $KeyPath).Path

  docker compose version | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail 'docker compose indisponível.' }

  # --- 2. Build -----------------------------------------------------------------------------
  Write-Step "Build das imagens ($ComposeFile)"
  docker compose -f $ComposeFile build
  if ($LASTEXITCODE -ne 0) { Fail 'docker compose build falhou.' }

  $Images = @(docker compose -f $ComposeFile config --images) | Where-Object { $_ -and $_.Trim() } | ForEach-Object { $_.Trim() }
  if ($Images.Count -eq 0) { Fail 'não foi possível resolver os nomes das imagens.' }
  Write-Host "    imagens: $($Images -join ', ')"

  # --- 3. Empacotar -------------------------------------------------------------------------
  # Salva o tar primeiro e só então compacta: no Windows PowerShell 5.1 o pipe/redirecionamento
  # de binário corromperia o arquivo, então usamos tar/gzip como processo externo.
  $Stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $Plain = Join-Path $env:TEMP "sompo-images-$Stamp.tar"
  $Archive = $Plain

  Write-Step "docker save -> $Plain"
  docker save $Images -o $Plain
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Plain)) { Fail 'docker save falhou.' }

  if (Get-Command tar -ErrorAction SilentlyContinue) {
    $Archive = "$Plain.gz"
    Write-Step "Compactando (tar + gzip) -> $Archive"
    tar -czf $Archive -C (Split-Path -Parent $Plain) (Split-Path -Leaf $Plain)
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Archive)) { Fail 'tar/gzip falhou.' }
    Remove-Item -LiteralPath $Plain -Force
  } elseif (Get-Command gzip -ErrorAction SilentlyContinue) {
    $Archive = "$Plain.gz"
    Write-Step "Compactando (gzip) -> $Archive"
    cmd /c "gzip -c `"$Plain`" > `"$Archive`""
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $Archive)) { Fail 'gzip falhou.' }
    Remove-Item -LiteralPath $Plain -Force
  } else {
    Write-Warning 'tar/gzip indisponíveis; enviando .tar sem compactação.'
  }

  # --- 4. Transferência ---------------------------------------------------------------------
  $RemoteCompose = "$RemoteDir/$ComposeFile"
  Write-Step "Preparando $RemoteDir na EC2 e copiando arquivos"
  ssh -i $KeyFull $RemoteHost "mkdir -p '$RemoteDir/deploy'"
  if ($LASTEXITCODE -ne 0) { Fail 'ssh/mkdir na EC2 falhou.' }

  scp -i $KeyFull $Archive "$RemoteHost`:$RemoteDir/"
  if ($LASTEXITCODE -ne 0) { Fail 'scp do arquivo de imagens falhou.' }

  scp -i $KeyFull $ComposeFile "$RemoteHost`:$RemoteCompose"
  if ($LASTEXITCODE -ne 0) { Fail 'scp do docker-compose falhou.' }

  scp -i $KeyFull $EnvDemo "$RemoteHost`:$RemoteDir/deploy/.env.demo"
  if ($LASTEXITCODE -ne 0) { Fail 'scp do deploy/.env.demo falhou.' }

  # --- 5. Carga na EC2 ----------------------------------------------------------------------
  # `docker load -i` detecta .tar/.tar.gz automaticamente.
  $RemoteArchive = "$RemoteDir/$(Split-Path -Leaf $Archive)"

  Write-Step 'Carregando imagens na EC2'
  ssh -i $KeyFull $RemoteHost "docker load -i '$RemoteArchive'"
  if ($LASTEXITCODE -ne 0) { Fail 'docker load na EC2 falhou.' }

  ssh -i $KeyFull $RemoteHost "rm -f '$RemoteArchive'"
  if ($LASTEXITCODE -ne 0) { Write-Warning 'não foi possível remover o arquivo de imagens na EC2.' }

  if ($Up) {
    Write-Step 'Subindo a stack na EC2 (docker compose up -d)'
    ssh -i $KeyFull $RemoteHost "cd '$RemoteDir' && docker compose -f '$ComposeFile' up -d && docker compose -f '$ComposeFile' ps"
    if ($LASTEXITCODE -ne 0) { Fail 'docker compose up -d falhou na EC2.' }
  } else {
    Write-Host '    imagens carregadas. Rode com -Up ou suba manualmente:'
    Write-Host "    ssh -i $KeyFull $RemoteHost `"cd '$RemoteDir' && docker compose -f '$ComposeFile' up -d`""
  }

  Write-Step 'Concluído'
}
finally {
  Pop-Location
  if ($Plain -and (Test-Path -LiteralPath $Plain)) { Remove-Item -LiteralPath $Plain -Force -ErrorAction SilentlyContinue }
}
