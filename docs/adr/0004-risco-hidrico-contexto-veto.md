# 0004 — Risco hídrico/geo é fato de contexto + veto de fato, não um score paralelo

A integração de risco geográfico/hídrico (base ANA de corpos d'água + clima) recebida de terceiros chega em duas formas: POC Python (`risco_hidrico_api.py`, scan em memória geopandas) e serviço TS/PostGIS (`sompo_geo_risk`, KNN `<->` + snapshots). Ambas modelam o fluxo `equipamento liga → GPS lat/lon → avaliar_equipamento → CRÍTICO/ALTO/MÉDIO/BAIXO → alerta no operador`, com um **score determinístico** `0.4·hídrico + 0.35·clima + 25·bônus zona_critica`. Este ADR fixa que esse valor **não é um score do produto**: é **fato de contexto** (eixo `context`) e **gatilho de veto de fato** no guardião.

## Status

accepted (2026-08-24) · ancorado em ADR-0001/0002/0003 e na resolução [`clima-api-spec`](wayfinder/tickets/clima-api-spec.md)

## Considered options

- **Portar `score_geo` como score do produto** — rejeitado: reintroduz o motor determinístico que o `CONTEXT.md` declara morto e colide com ADR-0001 (Gemini decide) e ADR-0002 (score em 2 níveis: `riskScore` vistoria / `asset_score` perfil). Criaria um **terceiro** número ambíguo — exatamente a ambiguidade "score sozinho" aposentada no glossário.
- **Só contexto para o Gemini** — bom, mas insuficiente: sem veto de fato o guardião não consegue forçar revisão numa situação operacional crítica (equipamento em zona de água + temporal), que é fato binário, não julgamento.
- **Fato de contexto + veto de fato** — **adotado** (ver Consequências).

## Consequences

- O risco geo/hídrico vira **insumo do eixo `context`** do formato B (ADR-0003), mapeado para `ContextVerdict` (`NORMAL|ATENCAO|CRITICO`) — **nunca** como `riskScore`/`asset_score`.
- Guardião ganha **voto de fato**: `zona_critica` (≤2 km de água) **e** condição adversa (temporal/rajada ≥70 km/h ou vazão GloFAS p>90) → inspeção `PENDING_REVIEW` + `alertas[]` operacional. Nunca decisão silenciosa.
- Dados em **PostGIS**: tabela `massas_dagua` (geometry 4326, índice GIST, KNN `<->`) + `geo_risk_snapshots` **append-only** (coluna `geom` gerada) — espelha a imutabilidade/hash chain do produto. A produção via PostGIS (e não geopandas em memória) é a arquitetura adotada.
- **Fornecedor adere ao `clima-api-spec`**: Open-Meteo primário + Flood API (GloFAS) via **adapter obrigatório**. **Não usar** Tomorrow.io nem OpenWeather One Call (licença ShareAlike/ODbL contamina produto fechado) — o fallback do pacote `sompo_geo_risk` é rejeitado. Um adapter único de clima+hidrico quando houver sobreposição.
- **GPS certificado**: o risco geo consome o GPS **após** o cruzamento anti-fraude (sidecar × declarado), nunca a posição bruta do cliente (`api-contract.md` §11 passo 4/8).
- **Sem dados → `ATENCAO`, nunca `NORMAL`** (modelos globais subestimam chuva convectiva no Brasil) — regra do `clima-api-spec`.
- Camada ANA é **proxy de proximidade** (distância a massa de água); enchente real (vazão/alagamento) vem do GloFAS. Proximidade de polígono **não** é flood risk.
- Slice **S10** (`clima/geo`) é o ponto de entrega; escopo no ticket `geo-hidrico-contexto-veto`.
- Nenhum campo de julgamento (score/classificação geo) trafega do cliente nem é aceito em `POST /api/inspections` (contrato §9.1) — o geo é derivado no servidor.
