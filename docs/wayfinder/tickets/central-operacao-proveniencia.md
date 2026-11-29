---
title: Central de proveniência e operação do produto
type: task
parent: map
blocked_by: [adaptador-telemetria-oracle]
status: open
assignee: ""
---

## Question

Como o admin demonstra que a integração está saudável e consegue investigar dados ausentes, vínculos inválidos e janelas de telemetria sem tocar na fonte Oracle?

## Scope

Definir uma visão operacional para último sucesso, janela coberta, volume agregado, qualidade, vínculos ativos, erros, replay e auditoria. Alinhar navegação/admin real com as seções que hoje estão marcadas como deferred.

## Acceptance

- Saúde da fonte e saúde da aplicação são distinguíveis.
- Cada importação/consulta relevante tem correlação e auditoria.
- Admin consegue identificar “sem telemetria” sem gerar score falso.
- Falhas, atraso e permissão insuficiente têm mensagens acionáveis.
- Não existe ação administrativa que escreva nas tabelas legadas de telemetria.
