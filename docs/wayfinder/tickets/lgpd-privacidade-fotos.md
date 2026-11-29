---
title: LGPD / privacidade de fotos e GPS
type: research
parent: map
blocked_by: []
status: resolved
assignee: ""
---

## Question

Produzir o guia de conformidade LGPD para captura de fotos com GPS/EXIF enviadas a um provedor de IA.

## Resolution (2026-08-17)

- **Strip de metadados:** remover EXIF/GPS **no device** (piexifjs/exifr) + re-encode e verificação server-side no ingest (sharp/Pillow/bimg). "Strip-all por padrão" — arquivo bruto com geolocalização nunca chega ao Gemini. Geolocalização para negócio registrada como dado estruturado à parte.
- **Pilha Gemini:** usar APENAS API Gemini paga OU Vertex AI. **Nunca AI Studio free tier nem Gemini consumidor** (treinam com dados + revisão humana). Postura produção+LGPD: Vertex AI em `southamerica-east1` (São Paulo) sob Cloud DPA + mecanismo do art. 33 da Res. ANPD CD 19/2024 + VPC-SC + DLP + audit logs. Fotos originais em storage no Brasil (`sa-east1`) separado do fluxo de IA.
- **Consentimento:** explícito/revogável com registro (timestamp, versão, quem); política de privacidade pt-BR; cobertura de coleta de foto, uso de geolocalização, envio a IA do Google e retenção.
- **Retenção:** ~12 meses alinhado ao ciclo agrícola, com exclusão automática.
- **Sem identificação de pessoas na v1** (evita dados sensíveis do art. 11); desfocar pessoas/placas antes da IA. RIPD/DPIA se alto risco/larga escala (art. 38).
- Implementação cobrada pelos tickets de captura/upload/pipeline (`ux-wizard-offline`, `upload-s3-assincrono`, `pipeline-gemini-backend`) como requisito não-negociável.
