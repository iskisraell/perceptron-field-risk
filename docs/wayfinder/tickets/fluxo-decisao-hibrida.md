---
title: Fluxo de decisão híbrida no produto
type: task
parent: map
blocked_by: [adaptador-telemetria-oracle, proveniencia-telemetria-externa]
status: open
assignee: ""
---

## Question

Onde a telemetria deve aparecer no fluxo do produto para aumentar a explicabilidade da vistoria sem substituir evidência visual, guardião factual ou revisão humana?

## Scope

Integrar contexto no Perfil do Equipamento, detalhe da inspeção, fila/workspace do Reviewer e visão administrativa de saúde da fonte. Definir estados sem telemetria, divergência, anomalia, vínculo ausente e replay.

## Acceptance

- Produtor entende o estado operacional e sua origem sem confundir com captura da vistoria.
- Reviewer vê contexto, janela, qualidade e divergências antes da decisão.
- Admin vê fonte, cobertura, falhas de importação e vínculos sem editar a fonte legada.
- Dossiê público mantém LGPD mínima e não expõe telemetria operacional bruta.
- Gemini recebe contexto estruturado; backend continua guardião de fatos e a decisão permanece humana na v1.
