---
title: Vínculo entre equipamento Sompo Field Risk e frota Oracle
type: task
parent: map
blocked_by: [inventario-verdade-sompo-field-risk]
status: open
assignee: ""
---

## Question

Qual é o vínculo auditável entre um `equipment.id` do produto e os identificadores de frota/contrato/cliente existentes no Oracle?

## Scope

Modelar uma tabela de crosswalk com fonte, identificadores Oracle, vigência, confiança, status e justificativa. Definir importação manual/assistida para a demonstração e regras para impedir associação incorreta por nome, placa ou serial sintético.

## Acceptance

- Um equipamento pode ter zero, um ou mais vínculos versionados.
- Cada vínculo tem `source_system`, IDs Oracle, período de validade, confiança e status.
- Não há consulta de telemetria sem vínculo explícito e auditável.
- Conflitos e vínculos expirados são visíveis para admin e não contaminam score automaticamente.
- Fixtures e testes usam identificadores anonimizados/demonstrativos sem copiar dados pessoais.
