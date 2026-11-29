# 0003 — Contrato de saída do Gemini: structured output com fatores por eixo (formato B)

O score de vistoria é emitido pelo Gemini como **JSON estruturado** que decompõe o julgamento — não um número nu. O modelo decide o score, mas com o raciocínio à mostra: fatores por eixo (condição física, conformidade operacional, contexto), observações, divergências (checklist × visão), flags de evidência, `ai_confidence`, `needs_human_review` e recomendação.

## Status

accepted (2026-08-18)

## Considered options

- **Score único direto** (`{ riskScore }`) — rejeitado no grill: caixa-preta; sem fatores não há explicação ("por que 62?"), nem auditoria, nem insumo para o passo de perfil, nem detecção de divergência checklist × visão.

## Consequences

- O snapshot imutável da vistoria guarda o structured output bruto (o raciocínio do modelo vira trilha auditável).
- O passo de perfil lê os fatores do histórico das últimas N vistorias.
- `ai_confidence`/`needs_human_review` alimentam a fila de revisão humana — o guardião de conflitos usa as divergências declaradas.
- O contrato JSON é versionado (schema evoluirá com a rubrica).
