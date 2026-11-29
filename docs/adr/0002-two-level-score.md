# 0002 — Score em dois níveis: vistoria (evento) + perfil do equipamento (ativo)

O protótipo tinha dois números (`scores.riskScore` e `equipment.latestRiskScore`), mas o segundo era apenas o espelho do último evento — sem tendência, sem consolidação, sem julgamento do ativo. O dono definiu no grill de 2026-08-18 a semântica correta: **o score é um índice de risco operacional (não probabilidade de sinistro)** e existe em **dois níveis complementares**:

- **Score de vistoria** — risco operacional do evento de inspeção (efêmero; julga condição física + conformidade operacional + contexto naquele momento). Insumo do perfil.
- **Perfil do equipamento** — risco do ativo ao longo do tempo, consolidado das últimas N vistorias (score atual, tendência, conformidade consistente, elegibilidade do Selo). Sustenta o Selo Sompo e o score-over-time do Dossiê.

## Status

accepted (2026-08-18)

## Considered options

- **Score único que serve para tudo** — rejeitado: um número não é simultaneamente evento, ativo, probabilidade e driver de desconto (ambiguidade que tornava o `risk_score` do protótipo confuso).
- **Perfil como espelho do último evento** — rejeitado: era o comportamento do protótipo (`mockBackend.ts:1306-1314`); não há perfil real.

## Consequences

- O modelo de dados precisa de uma entidade de **perfil do equipamento** (consolidada) separada dos snapshots de vistoria.
- Dashboards e Dossiê mostram os dois níveis; o comprador vê o perfil.
- O passo "Gemini analisa o perfil a partir das últimas vistorias" é um estágio próprio do pipeline (ver spec do motor).
