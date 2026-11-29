---
title: Selo Sompo + QR + Dossiê de Saúde (S12 design)
type: grilling
parent: map
blocked_by: [perfil-equipamento-gemini]
status: open
assignee: ""
---

## Question

Fechar o design do **Selo Sompo (CPC) + QR → Dossiê de Saúde** — o fechamento do ciclo para o comprador de usado. Base do defog (`docs/design/defog-synthesis.md` §4) + red team.

- **Emissão:** selo como certificado derivado de `score_snapshot` + `reviewer_decision_id`; v1 exige decisão humana (auto-selo pós-v1). Transação única idempotente (`UNIQUE(equipment_id, score_snapshot_id)` + `seals_one_active`).
- **Validade/ciclo de vida:** `valid_until` (12m da inspeção? — D2), `ACTIVE → EXPIRED | SUPERSEDED | REVOKED`, revogação (falha crítica → sistema; fraude → revisor), expiração (job diário).
- **QR:** token opaco (~43 chars), **só hash no banco**, URL pública `GET /api/public/dossiers/:token`, 404 genérico para inexistente.
- **Dossiê público (LGPD-safe):** sem auth, read-only; o que exibir (marca/modelo/ano, série mascarada, score-over-time, inspeções, selo) × nunca (GPS, nome, fotos brutas com identificação). Base legal (D5). Anti-abuso (rate limit, `noindex`, deep-link não enumerável).
- **Não-repúdio:** hash chain + assinatura **Ed25519 server-side** (chave em KMS, pública via JWKS).
- **Decisões do dono do defog:** D1 (auto-selo), D2 (validade), D3 (override do revisor), D4 (revogação), D5 (campos públicos + base legal), D14 (gestão da chave), D16 (re-inspeção × selo anterior).

**Entregável:** spec de emissão/ciclo de vida + contrato da API pública + DTO LGPD-safe + gestão de chave. Referência viva: `docs/design/defog-synthesis.md` §4–§5.
