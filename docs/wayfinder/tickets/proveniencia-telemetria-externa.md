---
title: Contrato de proveniência da telemetria externa
type: research
parent: map
blocked_by: [inventario-verdade-sompo-field-risk]
status: open
assignee: ""
---

## Question

Como o Sompo Field Risk informa, sem ambiguidade, que a telemetria é real, anonimizada, externa, histórica/replay e não foi capturada pela inspeção do aplicativo?

## Scope

Definir o contrato de proveniência para fonte, classificação do dado, período do evento, ingestão, anonimização, qualidade, granularidade geográfica, atualização e limitações. Definir o que pode aparecer para produtor, Reviewer, admin, dossiê público e apresentação.

## Acceptance

- Vocabulário fechado para `synthetic`, `real_anonymized_external`, `app_captured` e `derived`.
- Payload/API e componentes de UI conseguem mostrar origem, período e qualidade sem expor identificadores sensíveis.
- Replay/histórico não é apresentado como tempo real.
- Dossiê público não recebe telemetria bruta nem coordenadas desnecessárias.
- Contrato preserva telemetria como contexto/evidência, não como terceiro score.
