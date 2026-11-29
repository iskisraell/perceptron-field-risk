# Handoff — Sompo Field Risk · Analytics + mock images com IA

**Data:** 2026-08-23
**Projeto:** sompo-perceptron-v2
**Branch:** main (sincronizado com origin/main)
**Para:** nova sessão com capacidade de geração de imagens

## Objetivo da próxima sessão

Gerar **mock images das páginas analíticas** do Sompo Field Risk usando IA de geração de imagem, para explorar como a UI pode ficar rica, seguindo o design system Sompo. O protótipo HTML já define a estrutura e a direção; as imagens servem para jogar com o visual antes da implementação.

## O que já está entregue e verde (2026-08-23)

- **Loop funcional ponta a ponta**: vistoria (wizard offline, fotos reais via storage dev) → Gemini real (`gemini-2.5-flash`) → guardião → snapshot → revisão humana em 3 passos → selo → dossiê público via QR.
- **Fase 0**: app shell responsivo (rail config-driven por role, bottom nav mobile, redirect pós-login, SyncWidget, FarmContext, Clerk themado).
- **Fase 1**: configuração segmentada por papel (`/settings`).
- **Fase 2 parcial**: storage dev + Gemini inline (fotos reais), fixture dev mínima, revogação de selo + UI, atribuição de revisor + UI, fila do revisor em 3 passos.
- **Setup Clerk verificado**: 3 roles em `public_metadata.role`, webhook sincronizando `users`, espelho completo.
- **Gates**: typecheck/build/lint + 68 testes server, tudo verde.

## A lacuna que esta sessão ataca

O app **não é um produto ainda**: falta substância analítica e seed rico. O loop funciona, mas o produtor não descobre **o que fazer** com os dados. A direção (definida no brainstorm de produto) é transformar o app em uma ferramenta de decisão:

- Ranking de risco da frota (onde aplicar orçamento de manutenção).
- Próxima ação recomendada por ativo (de `recommendation` + fatores por eixo).
- Bloqueadores do selo (checklist de elegibilidade acionável).
- Selos vencendo em 30/60d (motor de retorno recorrente).
- Delta evento vs perfil (alerta de mudança súbita).
- Saúde da frota por classificação + cobertura por fazenda.

## Referência do protótipo (para as mock images)

**Arquivo:** `docs/design/redesign/analytics-prototype.html`
Abra no browser. Tem 3 views:
1. **Visão geral** (dashboard produtor): KPIs, barra de saúde da frota, atenção, selos vencendo, ranking de risco.
2. **Análises (período)**: KPIs do período, evolução do score de evento (com gate 70), eixos que mais pesam, divergências comuns, cobertura por fazenda.
3. **Perfil do equipamento (overtime)**: hero do ativo, timeline de score com faixas, próxima ação + bloqueadores, eixos ao longo do tempo.

O protótipo é simples de propósito (estrutura e direção). **O trabalho desta sessão é gerar mock images** dessas views (e variantes enriquecidas) para decidir o visual final.

## Design tokens Sompo (para gerar imagens on-brand)

```css
/* Cores */
--red: #D4032F;        /* DS v1.0 */
--red-site: #DF082A;   /* vermelho do site */
--red-hover: #B00327;
--red-dark: #8B0520;   /* claro: #8B0520 · escuro: #FECDCA */
--red-soft: #FFF1F1;   /* escuro: #3A1619 */
--red-focus: #F97066;

/* Superfícies (alternam claro/escuro via .dark) */
--bg: #FCFCFD;           /* escuro: #101214 */
--surface: #FFFFFF;      /* escuro: #1A1A1A */
--surface-subtle: #F7F7F7;/* escuro: #231F20 */
--ink: #1A1A1A;          /* escuro: #F7F7F7 */
--ink-muted: #666666;    /* escuro: #B2B2B2 */
--ink-soft: #98A2B3;
--border: #E0E0E0;       /* escuro: #4A4A49 */
--border-strong: #D0D5DD;

/* Estados */
--green: #039855;  --green-soft: #ECFDF3;  --green-dark: #027A48;
--amber: #F79009;  --amber-soft: #FFFAEB;  --amber-dark: #B54708;
--red-state: #F04438; --red-state-soft: #FEF3F2; --red-state-dark: #B42318;

/* Raios e sombras */
--radius-control: 10px; --radius-card: 15px; --radius-pill: 999px;
--shadow-card: 0 8px 24px rgba(16,24,40,.08);
--shadow-pop: 0 18px 40px rgba(16,24,40,.14);

/* Tipografia */
font-family: "Open Sans", system-ui, sans-serif;  /* 300-800 */
easing: cubic-bezier(.22,1,.36,1);
```

**Regras visuais:** cards com raio 15px e sombra suave, chips pill com dot colorido, KPIs com número grande extrabold, barras de distribuição segmentadas, sparklines de score (verde/âmbar/vermelho), tabelas limpas com headers uppercase. **Lockup: só `SOMPO` em caps** (não "Field Risk" no header do app real). Tema claro padrão; escuro para operador de campo.

## Regras de produto (inegociáveis para qualquer mock/UI)

1. **Score de vistoria (evento) ≠ perfil do ativo (overtime)**. Nunca confundir na UI: rotular séries como "evento" e o perfil como "consolidação".
2. **Números só de API ou fixture**, nunca fabricados. Agregados de frota sempre rotulados "dos N perfis carregados" com n explícito.
3. **Todo insight termina em CTA** (agendar manutenção, emitir selo, refazer vistoria, priorizar revisão). Gráfico decorativo não vale.
4. **Frontend consumidor fiel**: nunca decide score; o Gemini decide, o guardião veta.
5. **Copy em pt-BR sem travessão (—)** nem hífen como travessão. Sem jargão de contrato (RURAL_USER, formato B, ai_confidence, PORTFOLIO) na superfície.
6. **Não prometer o que o contrato não sustenta**: sem clima/telemetria (não existe), sem predição de tendência, sem valor residual firme.

## Skills sugeridas para a próxima sessão

- `frontend-design` — direção visual das mock images e variações enriquecidas.
- `unslop` — copy das imagens em pt-BR, sem travessão.
- `obsidian-memory` — recuperar o contexto de produto (notas de analytics/spec).
- `wayfinder` — se for avançar no roadmap P0.

## Próximos passos após as mock images (P0 lane)

1. **Seed de demonstração rico** (12+ equipamentos, histórias de tendência, 1 caso de fraude/divergência). É o que destrava o app "parecer vivo". Usar imagens geradas por IA para as fotos de vistoria (FRONT/LATERAL/SERIAL, variantes limpo/riscado/amassado/sujo).
2. **Dashboard do produtor**: barra de saúde + atenção + selos vencendo + ranking.
3. **Perfil do equipamento overtime**: timeline de score + delta + eixos + bloqueadores.
4. **Portfolio do analista**: distribuição por risco + pendências.
5. Depois: backend P1 (listagem com score, agregado SQL honesto, guardian verdicts) e P2 (dossiê funnel, valor residual).

## Artefatos de referência

- Protótipo: `docs/design/redesign/analytics-prototype.html`
- Roadmap: `docs/wayfinder/map.md`
- Spec do produto (brainstorm): consultar memória Obsidian `sompo-perceptron-v2` (nota de analytics/spec) ou a issue de tracking #18.
- Design system: `docs/design/redesign/MIGRATION-GUIDE.md` + `src/index.css`
