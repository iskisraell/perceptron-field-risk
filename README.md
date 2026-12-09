# Field Risk

> **Summary (EN).** Guided agricultural machinery inspection platform built as a FIAP academic project (Perceptron team). Field operators complete a 4-step offline-first checklist with 3 photos, Gemini evaluates the visual and operational evidence into a structured JSON verdict (Format B), a deterministic backend guards hard facts and conflicts (duplicate photo hashes, GPS divergence, checklist vs. vision mismatches, append-only hash chain), and approved machines receive an Ed25519-signed QR certificate linked to a public, LGPD-filtered Health Dossier.

Aplicação web full-stack para vistoria guiada de máquinas agrícolas, avaliação de risco operacional com visão computacional e emissão de certificado digital verificável por QR Code.

O operador roda a vistoria em campo, mesmo sem sinal. Quando o aparelho sincroniza, o backend valida integridade e antifraude, o Gemini gera um score estruturado por eixo e consolida o histórico do ativo ao longo do tempo. Se houver divergência entre o checklist e as fotos, o caso cai na fila de revisão humana. Máquinas aprovadas recebem um Certificado de Procedência e Conservação (CPC) com QR público filtrado para LGPD.

Projeto acadêmico desenvolvido pelo grupo Perceptron na FIAP, estruturado como produto completo de ponta a ponta.

## O problema

Na operação rural e no mercado de usados de máquinas agrícolas, quase toda vistoria ainda acontece por foto solta no WhatsApp e planilha manual. Isso gera três falhas recorrentes:

1. **Evidência sem lastro.** Fotos antigas reaproveitadas, metadados adulterados ou checklists marcados no automático sem conferência visual.
2. **Nota única sem explicação.** Misturar a condição de um dia ruim com a saúde histórica do equipamento impede distinguir desgaste crônico de um imprevisto pontual.
3. **Revenda às cegas.** Quem compra uma máquina usada recebe a palavra do vendedor, sem histórico auditável de manutenção nem prova de que o laudo não foi alterado depois.

O Field Risk separa captura em campo, julgamento por IA, trava determinística de fatos e revisão humana em camadas distintas, deixando cada decisão rastreável.

## Demo

As capturas abaixo foram gravadas com o frontend rodando localmente contra o dataset sintético do repositório (`server/db/fixtures/demo/`, 12 máquinas e 77 vistorias), sem chaves ou dados reais.

### 1. Vistoria guiada em 4 passos (offline-first)

O operador escolhe o equipamento e o modo de operação, registra o GPS, preenche o checklist binário, tira 3 fotos (frontal, lateral e placa de série) com remoção de EXIF e hash SHA-256 no navegador, e confirma o consentimento LGPD antes do envio.

![Fluxo completo da vistoria guiada em 4 passos](docs/media/vistoria-fluxo.gif)

### 2. Painel de operação e score em dois níveis

O painel agrega o índice operacional da fazenda, cobertura de selos e risco climático (Open-Meteo e GloFAS). Ao abrir um equipamento, o app exibe o perfil consolidado do ativo, tendência nas últimas vistorias e resumo nos três eixos avaliados.

![Navegação do painel operacional ao perfil consolidado do equipamento](docs/media/score-perfil.gif)

| Visão geral da fazenda | Perfil do equipamento e eixos consolidados |
|---|---|
| ![Painel principal da fazenda](docs/media/dashboard-visao-geral.png) | ![Perfil do equipamento com ScoreRing e 3 eixos](docs/media/perfil-equipamento-score.png) |

### 3. Fila de revisão humana, emissão de selo e dossiê público

Casos com risco alto, falha crítica declarada ou divergência entre checklist e visão vão para a fila do revisor em 3 passos (Contexto, Análise da IA e Decisão). Após aprovação, o sistema emite um token opaco e um QR que abre o Dossiê de Saúde público, sem exigir login e sem expor serial, GPS ou dados pessoais.

![Fluxo da fila de revisão humana até o dossiê público via QR](docs/media/revisao-selo-dossie.gif)

| Mesa de revisão (Análise da IA) | Dossiê público via QR (filtrado para LGPD) |
|---|---|
| ![Fila de revisão humana com score e divergências](docs/media/revisao-humana.png) | ![Dossiê público do equipamento com selo ativo e QR](docs/media/dossie-publico-qr.png) |

## Decisões de design

As decisões arquiteturais estão registradas em [`docs/adr/`](docs/adr/). Cinco escolhas definem como o sistema se comporta:

- **Gemini decide o score, mas o backend guarda os fatos ([ADR-0001](docs/adr/0001-gemini-decision-maker.md)).** Em vez de congelar regras rígidas para julgar fotos, o Gemini avalia a vistoria a partir de rubrica e prompt versionados (`server/src/motor/prompts.ts`). Em contrapartida, o backend (`server/src/motor/guardian.ts`) nunca aceita decisão silenciosa do modelo: ele barra score fora de 0 a 100, JSON inválido, foto duplicada por perceptual hash (`server/src/lib/phash.ts`), GPS divergente e conflito entre checklist e evidência visual, desviando o caso para revisão humana.
- **Score em dois níveis ([ADR-0002](docs/adr/0002-two-level-score.md)).** O sistema separa o **score de vistoria** (retrato efêmero de um evento) do **perfil do equipamento** (veredito consolidado das últimas N vistorias com tendência). Uma vistoria isolada boa não libera o selo se o histórico recente estiver piorando ou inconsistente.
- **Saída estruturada no Formato B ([ADR-0003](docs/adr/0003-structured-output-format-b.md)).** O modelo não retorna uma nota seca. Ele devolve JSON validado com veredito e fatores em três eixos (`physical_condition`, `operational_compliance` e `context`), lista de divergências, `ai_confidence` e `needs_human_review`. O snapshot bruto entra numa cadeia de hashes encadeada (`server/src/motor/hash-chain.ts`) para auditoria.
- **Risco climático e hídrico como contexto e veto ([ADR-0004](docs/adr/0004-risco-hidrico-contexto-veto.md)).** Clima (Open-Meteo) e vazão hídrica (GloFAS) não viram um terceiro score paralelo. Entram no eixo `context` e atuam como veto binário no guardião quando o equipamento opera próximo a corpo d'água sob tempo severo.
- **Persistência Oracle First e onboarding autosserviço ([ADR-0005](docs/adr/0005-oracle-first.md), [ADR-0006](docs/adr/0006-onboarding-autosservico-e-papeis.md)).** O backend persiste o domínio no schema `FR_*` do Oracle e lê telemetria legada em modo somente leitura, sem escrita cruzada. O produtor cria a própria fazenda sem depender de cadastro manual, enquanto papéis privilegiados exigem aprovação no servidor.

## Stack

- **Frontend.** React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router 7, Motion, Leaflet (cerca operacional), `qrcode.react` e fila offline em IndexedDB (`src/lib/offline/`).
- **Backend.** Node/Express 5 em TypeScript, Zod, Helmet, rate limiting por IP, idempotência por `Idempotency-Key`, upload assinado para S3 (`@aws-sdk/client-s3`) com fallback local em dev (`server/.dev-storage/`) e assinatura de selo em Ed25519 (`server/src/lib/seal-signing.ts`).
- **IA e automação.** SDK `@google/genai` com prompts e rubricas versionados (`docs/design/prompts/`), além de modo mock determinístico ligado por padrão em desenvolvimento para rodar e testar com custo zero.
- **Autenticação e banco.** Clerk com controle de acesso por papel via claims no servidor (produtor, operador de campo, revisor e administrador) e driver `oracledb` para o schema transacional `FR_*`.
- **Qualidade.** 46 suítes de teste no backend com Vitest cobrindo guardião, formato B, perceptual hash, cadeia de hashes, assinatura Ed25519, escopo por fazenda e fluxo de dossiê.

## Estrutura do repositório

```text
.
├── src/                  # Frontend React (painel, wizard offline, perfil, revisão, dossiê público)
├── server/               # API Express, motor Gemini + guardião de fatos, migrations Oracle e testes
├── docs/
│   ├── adr/              # Registros de decisão arquitetural (ADR-0001 a ADR-0006)
│   ├── design/           # Contratos de API, OpenAPI, rubricas, prompts e especificação do motor
│   ├── media/            # GIFs e screenshots usados neste README
│   └── ONBOARDING.md     # Guia detalhado de configuração local
├── deploy/               # Dockerfiles (API e web) e configuração Nginx
└── modulos/              # Entregas acadêmicas complementares (IoT, Python, Cibersegurança, ML)
```

Os trabalhos individuais das demais disciplinas do curso ficam organizados em [`modulos/README.md`](modulos/README.md), cada um com seu próprio guia de execução.

## Como rodar localmente

O passo a passo completo está em [`docs/ONBOARDING.md`](docs/ONBOARDING.md).

### Pré-requisitos

- [Bun](https://bun.sh/) (ou Node.js 22+)
- Chaves de desenvolvimento do Clerk e acesso ao Oracle se quiser exercitar o fluxo completo autenticado. Nenhuma credencial real vai para o repositório.

### 1. Instalar dependências e configurar ambiente

```bash
bun install
bun install --cwd server
cp .env.example .env.local
```

No `.env.local`:

- **Modo mock de IA (padrão).** Deixe `GEMINI_API_KEY` e `MOTOR_LIVE_MODE` em branco. O motor roda de forma determinística e sem chamadas externas. Para ativar o Gemini real em sandbox, preencha `GEMINI_API_KEY` e defina `MOTOR_LIVE_MODE=1`.
- **Storage de fotos em dev.** Sem `S3_BUCKET` e `AWS_REGION`, o backend grava evidências localmente em `server/.dev-storage/` (ignorado pelo Git).
- **Assinatura Ed25519 (opcional em dev).** Sem `SEAL_SIGNING_PRIVATE_KEY`, o endpoint `GET /api/public-key` responde `{ keys: [] }` e o app continua operando normalmente.

### 2. Subir frontend e backend

Abra dois terminais na raiz do repositório:

```bash
# Terminal 1: frontend (http://localhost:5173)
bun run dev

# Terminal 2: API (http://localhost:4000)
bun run dev:server
```

### 3. Scripts úteis

| Comando | O que executa |
|---|---|
| `bun run dev` | Servidor de desenvolvimento Vite |
| `bun run dev:server` | API Express com recarga via `tsx watch` |
| `bun run build` | Checagem de tipos e build de produção do frontend |
| `bun run typecheck` | Verificação TypeScript (`tsc -b`) |
| `bun run lint` | Lint com `oxlint` |
| `bun run --cwd server test` | Suíte Vitest do backend (guardião, motor, segurança e rotas) |

## Documentação de referência

- [`CONTEXT.md`](CONTEXT.md): glossário de domínio e limites semânticos do produto
- [`docs/design/motor-spec.md`](docs/design/motor-spec.md): especificação do pipeline de análise e consolidação
- [`docs/design/api-contract.md`](docs/design/api-contract.md) e [`docs/design/openapi.yaml`](docs/design/openapi.yaml): contratos REST e DTOs
- [`docs/design/rubric-vistoria.md`](docs/design/rubric-vistoria.md): rubrica de avaliação visual e operacional
- [`ACADEMICO.md`](ACADEMICO.md): contexto acadêmico do projeto na FIAP
