---
title: Adaptador de telemetria Oracle para contexto operacional
type: prototype
parent: map
blocked_by: [proveniencia-telemetria-externa, vinculo-equipamento-frota-oracle]
status: open
assignee: ""
---

## Question

Qual é o menor adaptador seguro que transforma a telemetria rodoviária Oracle em um snapshot operacional útil para uma inspeção/perfil sem importar o dataset bruto?

## Scope

Ler somente as tabelas Oracle existentes, selecionar uma ou poucas frotas/períodos anonimizados e calcular agregados demonstráveis: distância, duração, velocidade, eventos de condução e disponibilidade/qualidade. Persistir ou materializar apenas o contexto necessário, com origem e período.

## Acceptance

- Consulta é read-only, limitada por vínculo, período e volume.
- Resultado distingue ausência, baixa qualidade, normalidade e anomalia.
- Agregados são reproduzíveis e têm janela temporal explícita.
- Nenhum ID bruto sensível, coordenada exata ou placa aparece no produto.
- O adaptador entrega contexto consumível pelo pipeline sem introduzir cálculo paralelo de score.
