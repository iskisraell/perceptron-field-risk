---
title: C2PA / proveniência no MVP?
type: research
parent: map
blocked_by: []
status: resolved
assignee: ""
---

## Question

Decidir se C2PA entra no MVP ou fica para depois.

## Resolution (2026-08-17)

- **Decidido: POSTERGAR C2PA no MVP.** Custo (C2PA Conformance Programme + certificado US$50–500/ano) e atrito offline-first não se justificam; assinatura local no browser é caminho imaturo (o suportado é server-side).
- **Anti-fraude em camadas para o MVP:** (1) captura obrigatória in-app via `getUserMedia`/`<input capture>` (sem galeria), com binding appId/userId/deviceId/GPS/timestamp/serial em sidecar JSON no sync; (2) integridade de cópia: SHA-256 registrado no servidor + phash (Hamming ≤2) para dedupe perceptual + associação GPS-máquina + consistência entre as 3 fotos; (3) revisão humana em fila (`needs_review`) com parecer auditável.
- **Gatilhos para reavaliar C2PA antes:** fraude real de edição/adulteração de pixels (C2PA resolve; cena encenada NÃO resolve); existir verificador externo que valide credenciais; orçamento para o Conformance Programme.
- **Quando entrar:** assinatura SERVIDOR via c2pa-node no momento do sync (resolve offline-first + TSA online), chave em KMS/HSM (nunca no device), certificado da C2PA Trust List. Alternativa gerenciada: Truepic Capture.
- Detalhe operacional fundido no ticket `antifraude-camadas`.
