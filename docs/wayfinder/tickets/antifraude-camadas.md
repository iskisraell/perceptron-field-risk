---
title: Spec anti-fraude em camadas
type: research
parent: map
blocked_by: [upload-s3-assincrono]
status: open
assignee: ""
---

## Question

Definir a validação anti-fraude da evidência:

- EXIF/GPS cruzado com o declarado; divergência → suspeita.
- phash (Hamming ≤2) para detectar duplicata perceptual (mesma foto reusada).
- Consistência entre as 3 fotos (mesmo equipamento/local).
- Serial do LLM **nunca** aceito direto: validação de formato + coerência com a placa frontal.
- Flags de suspeita (GPS divergente, duplicata, confiança baixa, EXIF ausente, foto ilegível) → status `needs_review` → fila de revisão humana com parecer auditável.
- Nota: hash/EXIF provam integridade da cópia, não autenticidade da cena — human review é a última camada; C2PA fica em Fog.

## Especificação v1 (2026-08-17)

1. **Captura controlada:** foto tirada obrigatoriamente dentro do app via `getUserMedia`/`<input capture>` (sem importação da galeria), com binding appId/userId/deviceId/GPS/timestamp/serial da máquina em **sidecar JSON** no sync.
2. **Integridade de cópia (servidor):** SHA-256 registrado no ingest + phash (**Hamming ≤2**) para dedupe perceptual entre inspeções + heurística de associação GPS-máquina + consistência entre as 3 fotos.
3. **Fila de revisão humana:** flags de suspeita (GPS divergente, duplicata perceptual, confiança baixa, EXIF ausente, foto ilegível, serial não autêntico) → status `needs_review` → parecer auditável vinculado à identidade.
4. **C2PA:** postergado no MVP; quando entrar → assinatura no servidor no sync (KMS/HSM + TSA online), nunca no device. Ver `c2pa-proveniencia`.
