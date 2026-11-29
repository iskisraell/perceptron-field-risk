---
title: Contrato de evidência e fotos no Perfil do Equipamento
type: task
parent: map
blocked_by: [inventario-verdade-sompo-field-risk]
status: open
assignee: ""
---

## Question

Como o produtor deve abrir uma vistoria já concluída a partir do Perfil do Equipamento e visualizar suas evidências sem duplicar o fluxo detalhado já usado pelo Reviewer?

## Scope

Fechar o contrato de detalhe da vistoria, vínculo da timeline com a inspeção, autorização por papel e carregamento seguro das três fotos (`FRONT_VIEW`, `LATERAL_VIEW`, `SERIAL_PLATE`). Reutilizar o inspection mirror existente e preservar a separação entre resumo do perfil e decisão da vistoria.

## Acceptance

- Cada item da timeline abre uma inspeção específica.
- Produtor proprietário vê as três fotos e metadados permitidos; revisor vê o mesmo espelho com ações próprias; escopo externo recebe bloqueio correto.
- URLs de evidência são assinadas no servidor e não expõem storage interno.
- Estados de loading, ausência de foto, erro e inspeção em processamento são tratados.
- Testes cobrem owner, reviewer, fora de escopo e os três slots.
