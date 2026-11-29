---
title: Spec dados climáticos (fornecedor + mapeamento)
type: research
parent: map
blocked_by: []
status: resolved
assignee: ""
---

## Question

Escolher o fornecedor de API de clima para o produto rural brasileiro (geolocalização de fazendas/equipamentos), com mapeamento para `weatherRiskLevel` e `weatherRiskModifier`.

## Resolution (2026-08-17)

- **Primário (recomendado): Open-Meteo** — gratuito não-comercial sem key (~10k req/dia); comercial flat mensal ou self-host AGPLv3 + dados CC BY 4.0. Todas as variáveis do score numa única chamada (precipitação horária, rain vs showers convectivo, acumulados, probabilidade por ensemble 0.25°, rajadas, trovoada). **Flood API (GloFAS ~5km)** para o fator alagamento/vazão; **ECMWF IFS ~9km via best_match** cobre o Brasil.
- **Fallback:** Visual Crossing (Timeline API — legada, aposenta 31/12/2026 — 1.000 records/dia) para atual/histórico; **INMET** como fonte oficial de calibração de thresholds.
- **Evitar no MVP:** Google (billing ~US$100+/mês, cobertura rural BR não garantida), Tomorrow.io (caro), OpenWeather One Call (licença CC BY-SA/ODbL **ShareAlike** contamina produto fechado).
- **Adapter de clima obrigatório** desde o início (trocar fornecedor sem refatorar o score). Cache TTL por localidade/região (alerta é regional, não por fazenda).
- **Mapeamento:** `weatherRiskLevel = clamp(max(fatores base) + soma de modificadores, NORMAL, CRITICAL)`. Fatores base: chuva >15mm/h = CRITICAL; tempestade (trovoada/showers + rajada >70km/h); acumulado 24h>80mm / 72h>200mm (lama/saturação); vazão GloFAS p>90 (alagamento). Modificadores: +2 chuva/enchente com equipamento <100m de água; +1 solo saturado, prob ≥70% em 6h, rajada >60km/h, baixada 100-500m de água; −1 janela seca ≥12h com 72h <30mm. Proximidade de água e relevo vêm do cadastro geoespacial do produto. Em dúvida → ATTENTION/CRITICAL (modelos globais subestimam chuva convectiva no Brasil); sem dados → **ATTENTION**, nunca NORMAL.
- **Pendente do dono:** aval de Open-Meteo como primário (ver mapa Fog).
