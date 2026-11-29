---
title: Spike de persistência Oracle com paridade Postgres
type: prototype
parent: map
blocked_by: [modelo-oracle-completo]
status: open
assignee: ""
---

## Question

Qual implementação de driver/repositório permite executar um vertical slice do Sompo Field Risk em Oracle sem fingir que Drizzle/Postgres é portável por configuração?

## Scope

Testar uma fatia mínima que percorra organização, farm, equipamento, inspeção, evidência, análise, snapshot, perfil, decisão de Reviewer, selo, auditoria e idempotência. Medir compatibilidade de transações, JSON, paginação, concorrência e erros.

## Acceptance

- App consegue criar e consultar a fatia em Oracle com o mesmo contrato HTTP.
- Fixture representativa mantém contagem, FKs, estados, hashes e relações.
- Testes de contrato rodam contra Postgres e Oracle com resultados equivalentes.
- Imagens continuam fora do banco; somente metadados e referências são persistidos.
- A implementação tem caminho de rollback e não altera o Oracle fonte.
