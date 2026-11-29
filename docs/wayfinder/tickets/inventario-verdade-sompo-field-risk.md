---
title: Inventário de verdade do Sompo Field Risk
type: research
parent: map
blocked_by: []
status: open
assignee: ""
---

## Question

Qual é o contrato realmente implementado hoje entre frontend, backend, Postgres, fixtures, documentação e issues — e quais itens estão marcados como entregues sem evidência no código/runtime?

## Scope

Produzir uma matriz única de rotas, telas, endpoints, tabelas, estados, papéis, fixtures, jobs e issues. Reconciliar o schema efetivo de 20 tabelas com os modelos conceituais citados na documentação. Registrar explicitamente o que é implementado, parcial, mock/local, ausente ou stale.

## Acceptance

- Matriz frontend → endpoint → tabela/serviço → papel → estado de erro.
- Matriz Postgres → Oracle com todos os objetos atuais e decisões para entidades conceituais ausentes.
- Lista de gaps P0/P1 com evidência de arquivo/rota/teste.
- Fluxos completos desenhados para produtor, revisor Sompo, admin e dossiê público.
- Nenhum issue ou documento é tratado como verdade sem confirmação no código ou no runtime.
