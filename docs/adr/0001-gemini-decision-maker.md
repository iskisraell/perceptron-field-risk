# 0001 — Gemini é o decision maker do score

O protótipo usava um motor determinístico (`calculateInspectionScores`) e a decisão de 2026-08-17 fixava "a IA nunca é dona do score; motor determinístico decide". No grill de 2026-08-18 o dono reverteu o princípio: **Gemini é a visão e o decision maker** — dado um workflow/rubrica/prompt estabelecido, o modelo emite o score da vistoria a partir do visual + checklist + telemetria + APIs, e consolida o perfil do equipamento a partir das últimas vistorias.

## Status

accepted (2026-08-18) · supersede a fronteira "IA extrai, motor decide" de 2026-08-17

## Considered options

- **Motor determinístico puro (protótipo)** — rejeitado: não aproveita a visão como julgamento e congela regras rígidas que não capturam nuance de foto.
- **Gemini só extrai evidência + motor compõe** — rejeitado: o dono quer o modelo decidindo, não uma fórmula pesando outputs de LLM.
- **Gemini score único (caixa-preta)** — rejeitado: sem fatores explícitos não há explicação, auditoria nem insumo para o passo de perfil (ver ADR-0003).

## Consequences

- O backend deixa de ser o autor do score e vira **guardião de fatos duros** (anti-fraude, sanidade, estado, idempotência, imutabilidade) e **guardião de conflitos** (divergência checklist × evidência visual → revisão humana).
- O contrato de saída do Gemini precisa ser estruturado e rastreável (ADR-0003).
- Calibração futura do modelo (se/quando) exige dataset rotulado com outcome real — a regra de ouro continua valendo.
