# API Cheatsheet — Sompo Field Risk (rebuild)

> Onde obter e como verificar cada integração do rebuild.
> **Regra de ouro:** nunca commitar `.env`. Copiar `.env.example` → `.env.local` e preencher.
> **Regra LGPD:** produção usa Gemini **pago** ou Vertex AI `southamerica-east1`. Nunca AI Studio free/Gemini consumidor.

---

## 1. Auth — Clerk (precisa antes dos slices de auth)

| Variável | Onde pegar | Verificação |
|---|---|---|
| `VITE_CLERK_PUBLISHABLE_KEY` | Clerk Dashboard → seu App → **API Keys** → Publishable key | `curl "https://api.clerk.com/v1/instances" -H "Authorization: Bearer $CLERK_SECRET_KEY"` |
| `CLERK_SECRET_KEY` | Clerk Dashboard → **API Keys** → Secret key (nunca no frontend) | status 200 + JSON com instância |

Passos: [dashboard.clerk.com](https://dashboard.clerk.com) → sign up → **New Application** → copiar as 2 chaves.
Referência de endpoints: `https://api.clerk.com/v1/...` (BAPI). Frontend: `@clerk/react` Core 3.

---

## 2. IA — Google Gemini (análise visual das 3 fotos)

| Variável | Onde pegar | Verificação |
|---|---|---|
| `GEMINI_API_KEY` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) → Create API key | `curl "https://generativelanguage.googleapis.com/v1beta/models?key=$GEMINI_API_KEY"` |

- Modelos: `gemini-3.7-flash` (prod, GA 2026-08-13) / `gemini-2.5-flash` (free/MVP).
- **Atenção LGPD:** free tier treina com dados. Para produção: **Vertex AI** em `southamerica-east1` (São Paulo) com service account JSON + `GOOGLE_CLOUD_PROJECT`.
- SDK: `@google/genai` (`generateContent` + `responseJsonSchema`). Base: `https://generativelanguage.googleapis.com/v1beta`.

---

## 3. Clima — Open-Meteo (sem chave! 🎉)

| Base URL | Uso | Exemplo |
|---|---|---|
| `https://api.open-meteo.com/v1/forecast` | Clima atual/histórico por lat/lon | `...?latitude=-23.5&longitude=-46.6&current=temperature_2m,weather_code` |
| `https://flood-api.open-meteo.com/v1/flood` | Risco de alagamento (GloFAS) | `...?latitude=..&longitude=..&daily=river_discharge` |
| `https://geocoding-api.open-meteo.com/v1/search` | Reverse/forward geocode | `...?name=Araraquara&count=5` |

- **Grátis** (~10k req/dia, bom p/ MVP). Adapter obrigatório (trocar depois se precisar).
- Fail-safe: sem dados → `ATTENTION`, nunca `NORMAL`.

---

## 4. AWS — EC2 + RDS + S3 + CloudFront (Fase 3; lab em andamento)

| Variável | Onde pegar | Verificação |
|---|---|---|
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | AWS **IAM → Users → seu user → Security credentials → Create access key** (ou **AWS Academy Lab → AWS Details** ↓) | `aws sts get-caller-identity` |
| `AWS_REGION` | `sa-east-1` (São Paulo, residência de dados LGPD) | `aws configure list` |
| `DATABASE_URL` (RDS) | RDS console → seu DB → **Endpoint** (`host`, `port 5432`, `dbname`, `user`, `password`) | `psql "$DATABASE_URL" -c "select 1"` |
| `S3_BUCKET` / `S3_REGION` | S3 console → bucket privado (uploads) | `aws s3 ls s3://$S3_BUCKET` |
| `S3_CLOUDFRONT_URL` | CloudFront → distribution → **Distribution domain name** | `curl -I "https://$S3_CLOUDFRONT_URL/..."` |
| `REDIS_URL` | ElastiCache (Redis) OU local dev | `redis-cli -u $REDIS_URL ping` |

- **Local dev:** RDS → Postgres via Docker; Redis via Docker. Não precisa de AWS para M0–M2.
- S3: presigned PUT (uuidv7 = s3_key), bucket privado + CloudFront signed URLs p/ visualização.

---

## 5. Opcionais grátis (sem chave)

| Serviço | Uso | URL |
|---|---|---|
| **ViaCEP** | CEP → endereço (cadastro de fazenda) | `https://viacep.com.br/ws/{cep}/json/` |
| **Nominatim/OSM** | Reverse geocode lat/lon → cidade | `https://nominatim.openstreetmap.org/reverse?lat=..&lon=..` (rate-limit 1 req/s) |

---

## Checklist "me traz isso" (ordem de uso)

1. **Agora / M0:** Clerk `VITE_CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY`.
2. **M2 (brain):** `GEMINI_API_KEY` (free p/ dev; Vertex depois).
3. **M2:** nenhuma — Open-Meteo é sem chave.
4. **M1/M3 dev:** Postgres + Redis locais (Docker) — sem chave.
5. **M4:** AWS access keys + região + RDS/S3/CloudFront/Redis provisionados no lab.
