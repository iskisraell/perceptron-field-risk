---
title: Spec upload S3 + fila assíncrona
type: research
parent: map
blocked_by: [scaffold-base]
status: parcial
note: Storage dev entregue (LocalDevStorageClient, commit 5fd1c8c); S3 real/CloudFront/BullMQ são F4.
assignee: ""
---

## Question

## P0.4 — evidência staged no MVP

`evidence_assets.inspection_id IS NULL` representa um upload staged: o arquivo já foi aceito pelo fluxo de upload, mas ainda não foi vinculado a uma vistoria submetida. Ele não é evidência de vistoria, não entra no histórico do equipamento e não participa de perfil, score, selo ou analytics.

Regras de integridade:

- somente o produtor autenticado pode reivindicar o upload staged ao submeter a vistoria;
- o vínculo deve ocorrer antes de o item aparecer no detalhe/histórico; depois do vínculo, a unicidade de slot é por `(inspection_id, slot)`;
- um upload staged não pode ser usado para completar a fixture nem ser contado como “vistoria minha”;
- o MVP não executa limpeza automática nem apaga arquivos nesta fase; TTL, quarentena e retenção precisam de decisão operacional antes do worker de cleanup;
- o Gate P0 deve auditar separadamente staged legítimos, staged sem vínculo e evidências vinculadas a inspeções fora do escopo. Qualquer correção deve ser feita em rotina autorizada e transacional, nunca escondida no frontend.

Desenhar o fluxo de upload e análise assíncrona (passos 4–5 do fluxo):

- `POST sign-upload` → presigned PUT direto ao S3 privado (chave gerada no servidor, uuidv7 = s3_key, MIME allowlist jpeg/webp/png/heic, ≤10–20MB).
- `POST confirm` → magic bytes, EXIF/GPS, SHA-256, phash; enfileira job.
- Fila BullMQ/Redis no EC2; **nenhum request síncrono faz trabalho pesado**; idempotência por uploadId (at-least-once).
- CORS do bucket configurado para o origin do app (gotcha #1 do PUT direto).
- Visualização pós-análise via CloudFront signed URL (60s–10min) + polling `GET /api/evidence/:id`.
