# Sompo Field Risk

Vistoria guiada de máquinas agrícolas com IA. O operador roda o fluxo offline, a IA avalia o equipamento e o resultado vira o Selo Sompo (CPC), um QR que abre o Dossiê de Saúde da máquina para a revenda.

Produto real, de portfolio (decisão do dono, 2026-08-17). Rebuild do protótipo FIAP/Perceptron.

## Stack

- **Frontend:** React 19 + Vite 8 + TypeScript, Tailwind CSS v4 (CSS-first), Motion para animação de entrada
- **Auth:** Clerk, login e RBAC via claims
- **Backend:** Node/Express + TypeScript (`@clerk/express`), **Oracle First** (schema `FR_*` transacional, ADR-0005); S3 e Redis no roadmap
- **IA:** Gemini, dono do score de vistoria (formato B) e do perfil do equipamento
- **Design:** marca Sompo, vermelho `#DF082A`/`#D4032F`, Open Sans, cards com raio 15px, tema claro/escuro

## Conceito do motor

- **Score de vistoria** (evento): o Gemini analisa cada vistoria (fotos + checklist + contexto) e emite score e fatores por eixo (formato B).
- **Perfil do equipamento** (ativo): o Gemini consolida as últimas N vistorias, dá o veredito do ativo e sustenta o Selo.
- **Backend como guardião de fatos:** anti-fraude, sanidade, estado, idempotência, imutabilidade.

Documentação: [`CONTEXT.md`](CONTEXT.md) · [`docs/wayfinder/map.md`](docs/wayfinder/map.md) · [`docs/design/motor-spec.md`](docs/design/motor-spec.md) · [`docs/adr/`](docs/adr/) · [`docs/design/redesign/MIGRATION-GUIDE.md`](docs/design/redesign/MIGRATION-GUIDE.md)

## Setup

O passo a passo para um clone novo está em [`docs/ONBOARDING.md`](docs/ONBOARDING.md). O resumo é:

```powershell
bun install
Set-Location server
bun install
Set-Location ..
Copy-Item .env.example .env.local
```

Depois de preencher `.env.local`, abra dois terminais na raiz:

```powershell
bun run dev          # frontend; normalmente :5173
bun run dev:server   # backend :4000
```

O backend fica em `server/` e tem os próprios scripts. Para executar um script dele a partir da raiz, use `bun run --cwd server <script>`. **Oracle First** (ADR-0005): o app lê e escreve no schema `FR_*` do Oracle.

> Dev: as fotos das vistorias ficam em `server/.dev-storage/` (o backend serve via `/dev-storage`, só fora de produção) e o Gemini recebe as fotos inline (base64). Em produção (F4) isso vira S3/CloudFront. Com `GEMINI_API_KEY` no `.env.local`, o motor usa o Gemini real; sem a chave, usa o mock determinístico.

App shell responsivo (Fase 0), configuração segmentada por papel (`/settings`, Fase 1), fila de revisão em 3 passos, revogação de selo e atribuição de revisor (Fase 2 parcial) já estão no código. Veja `docs/wayfinder/map.md` para o estado do roadmap.

## Scripts

| Script | O que faz |
|---|---|
| `bun run dev` | Vite dev server (frontend) |
| `bun run dev:server` | Backend Express (tsx watch) |
| `bun run build` | typecheck + build de produção |
| `bun run typecheck` | `tsc -b` |
| `bun run lint` | oxlint |
