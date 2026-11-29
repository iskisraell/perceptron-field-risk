---
title: Integração geo/hídrico — fato de contexto + veto de fato (não é score)
type: design
parent: map
blocked_by: []
status: open
---

## Question

Como integrar o risco geográfico/hídrico (base ANA de corpos d'água + clima) recebido de terceiros (`risco_hidrico_api.py` / `sompo_geo_risk`) **sem reintroduzir um motor determinístico de score** no produto — alinhado a ADR-0001 (Gemini decision maker), ADR-0002 (score em 2 níveis) e à resolução de fornecedor de clima já fechada?

## Resolution (2026-08-24) — ADR-0004

O risco geo/hídrico **não é um score do produto**. Ele entra em duas camadas:

1. **Fato de contexto → eixo `context`** (formato B, ADR-0003): o pack de contexto enviado ao Gemini (passo 7 da coreografia, `api-contract.md` §11) passa a incluir `dist_agua_km`, `corpo_dagua`, `risco_climatico` e `zona_critica` como **fatos**, mapeados para `ContextVerdict` (`NORMAL | ATENCAO | CRITICO`). O Gemini pesa isso no julgamento do eixo — igual já faz com clima.
2. **Veto de fato no guardião**: `zona_critica` (≤2 km de água) **e** condição adversa (temporal/rajada ≥70 km/h, ou vazão GloFAS p>90) → inspeção `PENDING_REVIEW` + `alertas[]` operacional. É fato binário, não julgamento; nunca mudança silenciosa de score.

## Escopo (slice S10 — clima/geo)

### 1. Camada de dados (PostGIS)
- [ ] Tabela `massas_dagua` (geometry 4326, índice GIST) + importação da base ANA por estado (script de import, espelho de `importar_ana.py`).
- [ ] Tabela `geo_risk_snapshots` **append-only** (coluna `geom` gerada `ST_MakePoint(lon,lat)`, `row_hash`/`prev_hash` se encadeada por vistoria) — espelha imutabilidade/hash chain do produto.
- [ ] Função `fn_risco_hidrico(lat, lon)` (KNN `<->`, retorna dist_km + nível + score + zona_critica) — reutiliza o padrão PostGIS do `geoRiskService.ts`, com a base ANA.

### 2. Serviço `avaliarGeoRisk` (backend)
- [ ] Combina hídrico (ANA) + clima (adapter) → `GeoRiskSnapshot { lat, lon, hidrico, climatico, alertas[] }`.
- [ ] **Adapter de clima obrigatório** (já decidido no `clima-api-spec`): Open-Meteo primário + Flood API (GloFAS) para o fator enchente. **Sem** Tomorrow.io / OpenWeather One Call.
- [ ] Consome **GPS certificado** (pós anti-fraude sidecar × declarado), nunca posição bruta do cliente.

### 3. Pontos do pipeline
- [ ] Ponto 1 — injeta os fatos no **pack de contexto** do Gemini (eixo `context`/`ContextVerdict`).
- [ ] Ponto 2 — **veto de fato** no guardião (condição 1 ∩ 2 acima) → `PENDING_REVIEW` + flag operacional.
- [ ] Nenhum campo de julgamento geo/score viaja do cliente nem é aceito em `POST /api/inspections` (contrato §9.1).

### 4. Superfície opcional (fora da v1 se não couber no slice)
- [ ] Alerta de segurança em campo (fluxo do print): `equipamento liga → GPS → avaliar → CRÍTICO/ALTO/MÉDIO/BAIXO → notifica operador` — produto próprio de dispatch/segurança/atolamento. Postergável para F4+.

## Fora de escopo / não fazer

- ❌ Portar `score_geo`/`score_final` como `riskScore` ou `asset_score` (viola ADR-0001/0002; reintroduz o motor determinístico morto).
- ❌ Usar o fallback Tomorrow.io / OpenWeather One Call do pacote original (licença/ShareAlike).
- ❌ Tratar proximidade a massa de água como flood risk (usar GloFAS para enchente).
- ❌ Aceitar qualquer score/classificação geo vindo do cliente.

## Acceptance

- [ ] Guardião veta por fato binário (zona crítica × condição adversa) → `PENDING_REVIEW` auditável, sem rejeição silenciosa.
- [ ] Pack de contexto do Gemini carrega os fatos geo/hídricos (dist, corpo d'água, zona crítica) mapeados para `ContextVerdict`.
- [ ] Nenhum `riskScore`/`asset_score` derivado de regra determinística geo; score segue decidido pelo Gemini.
- [ ] Test label/contrato atualizado: formato B mantém eixo `context` (`ContextVerdict`), sem novo campo de score.
- [ ] Sem dados → `ATENCAO`, nunca `NORMAL` (regra do `clima-api-spec`).
