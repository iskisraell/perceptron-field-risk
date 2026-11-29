---
title: Modelo Oracle completo do Sompo Field Risk
type: research
parent: map
blocked_by: [inventario-verdade-sompo-field-risk]
status: open
assignee: ""
---

## Question

Como representar no Oracle todas as 20 tabelas efetivamente usadas pelo app, suas integridades e seus triggers sem perder o comportamento de auditoria e imutabilidade do Postgres?

## Scope

Produzir uma matriz Postgres → Oracle para tabelas, colunas, enums, UUIDs, JSONB, timestamps, booleanos, arrays, índices únicos parciais, FKs, checks, idempotência, append-only e hash chain. Separar schema fonte de telemetria de `SOMPO_APP` e decidir quais entidades conceituais ausentes entram agora ou ficam fora do escopo.

## Acceptance

- DDL Oracle versionado para o vertical slice e plano para as 20 tabelas.
- Toda conversão não trivial tem decisão e teste de equivalência.
- Triggers PL/SQL cobrem append-only/hash chain onde o contrato exige.
- Não há alteração nas tabelas legadas de telemetria.
- Permissões distinguem leitura da fonte Oracle e escrita do schema do produto.
