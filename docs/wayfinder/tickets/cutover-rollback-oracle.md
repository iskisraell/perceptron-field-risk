---
title: Paridade, cutover e rollback Postgres para Oracle
type: task
parent: map
blocked_by: [spike-persistencia-oracle-paridade, fluxo-decisao-hibrida]
status: open
assignee: ""
---

## Question

Quais evidências permitem afirmar que o Sompo Field Risk pode sair do PostgreSQL e operar no Oracle sem perda de dados, autorização, auditoria ou comportamento do produto?

## Scope

Definir ensaio de migração, congelamento, carga, contagem, FKs, checks, hashes, anexos, perfis, selos, idempotência, permissões, leituras sombra, observabilidade, cutover, rollback e critério de abortar. Separar migração do app da leitura da telemetria externa.

## Acceptance

- Relatório de paridade cobre as 20 tabelas e relações reais.
- Backup/restauração e rollback são ensaiados antes de qualquer corte.
- Leituras sombra não alteram decisões, selos ou a fonte Oracle.
- Existem métricas de erro e reconciliação pós-cutover.
- Cutover só é autorizado após testes verdes, aprovação do dono e registro da janela.
