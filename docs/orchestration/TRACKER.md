# Tracker - Sompo Field Risk

Tracker local do loop de execucao. Espelha a secao Estado de docs/orchestration/EXECUTION-LOOP.md, que guarda as especificacoes detalhadas.
Atualizado: 2026-09-14.

## Norte

Demo da Sprint 4 em cerca de 2 dias. O foco e o app funcionando e polido, nao os entregaveis da disciplina. A Sprint 3 ja foi entregue.

## Ambiente (verificado 13/09)

| Item | Estado |
|---|---|
| API | http://localhost:4000 no ar |
| Front | http://127.0.0.1:5177 respondendo 200 |
| Oracle | /api/health/oracle ok, appSchemaTables 32, telemetria alcancavel |
| Suite server | 187 testes em 25 arquivos, verdes |
| Typecheck front | exit 0 |
| Git | main em a03166e, sincronizada com origin, nenhum PR aberto |
| Dossie publico | token demo responde 200, score 24, selo ACTIVE ate 2027-03-10 |
| /api/public-key | JWKS Ed25519 ativo, kid dev-2026-09-13 |

## Board

| Slice | O que entrega | Status | Handle |
|---|---|---|---|
| S0 | Higiene: docs que mentem sobre postgres, nome do teste D5, mapa do wayfinder | CONCLUIDO E VERIFICADO | 20260913-164413-ef749de9 |
| S0b | Restos de Postgres fora da allowlist do S0 | CONCLUIDO E VERIFICADO | 20260913-173454-a5b468f5 |
| S1 | D5 completa: CTA de verificacao detecta a chave de verdade | CONCLUIDO E VERIFICADO | 20260913-173456-73943985 |
| S3 | Miniaturas com fallback em vez de travar em carregando | CONCLUIDO E VERIFICADO | 20260913-173459-d937f076 |
| S3b | Mesmo defeito de miniatura em inspection-timeline.tsx | CONCLUIDO E VERIFICADO | 20260913-174821-212f15c5 |
| S4 | Frota por papel: operador e revisor, revisor com frota por cliente | CONCLUIDO E VERIFICADO | 20260913-174818-b9951dfe |
| S4b | Operador abrir o detalhe do equipamento (sem ampliar backend) | CONCLUIDO E VERIFICADO | 20260913-181644-fc0f94b2 |
| S2 | Scheduler de selo, in-process com env gate | CONCLUIDO E VERIFICADO | 20260913-175606-0456b04e |
| S2b | Aviso de selo vencendo em 30 e 60 dias | CONCLUIDO E VERIFICADO | 20260913-185502-7ce01746 |
| S7 | Clima e geo no eixo de contexto | JA EXISTIA - VERIFICADO | - |
| S5a | Antifraude sem dep nova: hash chain adulterado + divergencia computada | CONCLUIDO E VERIFICADO | 20260913-182949-8b5238e4 |
| S5b | Antifraude: phash real no lugar do mock | CONCLUIDO E VERIFICADO | 20260913-185504-10350e76 |
| B | Dossie: foto do equipamento + calendario do ativo | CONCLUIDO E VERIFICADO | 20260913-182947-d786b4aa |
| S6 | S3 real e worker assincrono | IMPLEMENTADO E VERIFICADO LOCAL (testes); sem validacao AWS real: credenciais do lab com ExpiredToken | - |
| S9 | CI/CD, compose AWS e runbook | ENTREGUE (CI, runbook e compose); deploy real pendente de credencial AWS valida | - |

## Ciclo 5 - evidencia (S6, S9) - 14/09

| Item | Estado factual |
|---|---|
| S6 backend (S3 real + worker) | Implementado e verificado localmente (typecheck + suite server vitest); **nao validado contra AWS real**: os perfis AWS estao com ExpiredToken (lab expirado) |
| S9 CI | `.github/workflows/ci.yml` criado: push/PR para main roda front (install/typecheck/lint/build) e server (install/typecheck/test). Sem deploy, sem credencial AWS |
| S9 compose | `docker-compose.aws.yml` corrigido: volume do dev-storage passou de `./.dev-storage` para `./server/.dev-storage:/app/dist/.dev-storage` (read-write, obrigatório para o PUT local); `docker compose config` exit 0 |
| S9 runbook | `docs/runbooks/deploy-aws-demo.md` (renovar credenciais do lab, env.demo, bucket S3 + CORS, build/save/scp/load, health, fluxo de foto, cleanup) |
| S9 script | `scripts/aws-demo-deploy.ps1` (build, save/gzip, scp, docker load; `-Up` opcional), nao executado |
| Deploy real | Pendente: sem credencial AWS valida (Start Lab -> credenciais temporarias) nao ha validacao ponta a ponta em EC2/S3 |

## Ciclo 3 - evidencia (B, B-fix, S5a)

## Ciclo 4 - evidencia (S2b, S5b)

| Commit | Slice | Verificacao do orquestrador |
|---|---|---|
| b1439e6 | S2b | 31 arquivos / 243 testes verdes; limiar 30 precede o 60, bordas exatas contam, vencido segue expirado; campo aditivo no serializer |
| 4abaaa7 | S5b | 34 arquivos / 262 testes verdes; pHash real substitui o mock; duplicata no mesmo lote vira PHASH_DUPLICATE no guardiao |

### Estado final do plano

| Antes | Depois |
|---|---|
| phash era `mock-phash-<uploadId>` e `PHASH_DUPLICATE` nunca podia existir | pHash DCT real (jimp, puro JS) + deteccao ligada em `deriveAntiFraudFacts` |
| hash chain gravado mas nunca verificado | verificador de cadeia + 11 testes de adulteracao |
| divergencia vinha so como texto do Gemini | backend compara checklist x visao e emite fato proprio, sem tocar no score |

Limite registrado: a comparacao de phash cobre o lote da mesma vistoria. Entre vistorias exigiria consulta nova ao reader.

| Commit | Slice | Verificacao do orquestrador |
|---|---|---|
| fd0e00d | B | 30 arquivos / 230 testes verdes; foto servida so para LATERAL_VIEW com selo vigente; 6 testes de fronteira |
| 0a0b67a | S5a | cadeia de hash verificavel com teste de adulteracao; divergencia checklist x visao vira fato persistido e forca revisao, sem tocar no score |
| 31f3035 | B-fix | defeito achado so no navegador, nao pela API: CORP bloqueava a imagem e o calendario mostrava ISO cru |

### Bug que a API nao mostrava (B-fix)

A foto respondia 200 com JPEG de 175 KB e `photoAvailable: true`, mas nao aparecia na pagina.

| Sintoma | Causa | Correcao |
|---|---|---|
| `<img>` com naturalWidth 0 | helmet envia `Cross-Origin-Resource-Policy: same-origin` por padrao; o front roda em `127.0.0.1:5177` e a API em `localhost:4000`, entao o browser recusa embutir. O `/dev-storage` ja tinha essa correcao; a rota nova do dossie nao herdou | `Cross-Origin-Resource-Policy: cross-origin` na rota da foto, com teste travando o header |
| Calendario com `2026-08-10T12:00:00.000Z` cru | `formatDayMonth` dividia o ISO completo por hifen e o terceiro segmento virava `NaN`, devolvendo o valor cru | helper `datePart` cortando em `YYYY-MM-DD` |

Prova ao vivo no T3 browser: foto renderizando 600x900 e o bloco `Acompanhado desde 03/2024 - Ultima vistoria em 10/08/2026`, com `AGOSTO DE 2026 / 10/08`.

## Ciclo 2 - evidencia (S3b, S4, S4b, S2)

| Commit | Slice | Verificacao do orquestrador |
|---|---|---|
| 981d629 | S3b | mesmo padrao do S3 aplicado no Thumbnail inline; 187 testes verdes |
| b404510 | S4 | 27 arquivos / 201 testes verdes; typecheck 0; lint 0; gate de linha segue em ctx.farmIds |
| 33d0d7b | S4b | rota /equipment/:id aceita FIELD_OPERATOR; /inspections/:id NAO foi ampliada; CTA de produtor oculto |
| b0bd34b | S2 | scheduler desligado por default, gate extra em producao, sem ciclo concorrente, erro isolado; caminho de producao do job intacto |

## Correcao de premissa: S7 nao precisava ser construida

O loop listava S7 ("Clima e geo") como PENDENTE. Verificado nesta sessao: ja existe e funciona.

| Evidencia | Onde |
|---|---|
| Adapter Open-Meteo com fail-safe | server/src/lib/weather.ts:99 (erro -> ATTENTION) |
| GloFAS para vazao | weather.ts:175-204 (discharge ausente -> UNAVAILABLE + ATTENTION) |
| ZARC/MAPA | server/src/lib/zarc.ts:86 getPlantingWindow |
| Rota de contexto | server/src/routes/context.ts (POST e GET /api/context/weather) |
| Teste do fail-safe | server/src/lib/weather.test.ts:27 "falha de rede -> ATTENTION, nunca NORMAL" (3 testes verdes) |
| UI do eixo | src/components/riscos/climate-operation.tsx (clima x operacao x safra x areas de risco) |

Sem ShareAlike: o fornecedor usado e Open-Meteo, nunca OpenWeather One Call.

## Ciclo 1 - evidencia (S0b, S1, S3)

Tres commits, verificados pelo orquestrador antes do push:

| Commit | Slice | Verificacao do orquestrador |
|---|---|---|
| f495e06 | S0b | rg sem ocorrencia de DATABASE_URL/db:migrate/db:seed/db:fixture nos 3 arquivos; restaram so 2 mencoes historicas justificadas |
| a4b260a | S1 | CTA "Verificar autenticidade do selo" renderizado ao vivo no navegador no dossie publico; /api/public-key serve kid dev-2026-09-13 |
| 6d1c80b | S3 | leitura do codigo final: erro vence loading, sem retry na mesma URL, reset na troca de url |

Gate do ciclo: typecheck exit 0, oxlint src exit 0 (so warnings pre-existentes), server 187/187 em 25 arquivos.

## Backlog do dono (anotado em 13/09)

| # | Pedido | Onde | Observacao |
|---|---|---|---|
| B-1 | Colocar a foto do equipamento na pagina do dossie | src/pages/Dossier.tsx | Hoje o dossie publico nao mostra a evidencia lateral, so texto e score |
| B-2 | Visao de calendario com marcos do tipo "desde X" | src/pages/Dossier.tsx | Linha do tempo do ativo por data; os marcos ja existem como inspects (data, modo, classificacao, score e decisao do selo) |

Ambos sao do dossie publico. Entram depois das slices criticas da demo (S4, S2) e nao bloqueiam nada.

## Bug encontrado e corrigido hoje (D5 nunca funcionou de verdade)

O caminho de chave em base64 DER de uma linha, que e o formato recomendado no .env, estava quebrado desde a fatia D5.

- Causa: server/src/lib/seal-signing.ts chamava createPrivateKey com um Buffer cru. O Node trata Buffer como PEM e falha com NO_START_LINE. DER exige o objeto com format der e type pkcs8.
- Por que passou: os testes so exercitavam o caminho PEM, via generateDevEd25519().privatePem, e a rota public-key usava um signer desativado.
- Correcao: createPrivateKey({ key, format: 'der', type: 'pkcs8' }) mais dois testes de regressao (base64 DER e material invalido).
- Efeito: /api/public-key agora serve a JWKS e o selo emitido passa a ter assinatura real.

## S0 - evidencia

Quatro arquivos alterados, exatamente os da allowlist: .env.example, docs/ONBOARDING.md, server/src/routes/dossier.test.ts, docs/wayfinder/map.md.
Verificacao independente do orquestrador: 187 testes em 25 arquivos, typecheck exit 0, APP_DB_PROVIDER=oracle nos dois arquivos.

## S0b - restos de Postgres levantados pelo S0

| Local | Problema |
|---|---|
| .env.example linhas 36 a 39 | Ainda descreve Postgres 16 local via docker-compose.yml e cita bun run --cwd server db:migrate, script que nao existe mais |
| docs/ONBOARDING.md linhas 3, 8, 49 e secao 3 | Instrui db:migrate, db:seed, db:fixture e db:fixture:reconcile, todos removidos. DATABASE_URL nao e lido pelo runtime |
| server/src/lib/app-storage.ts linhas 11 a 16 | Ainda aceita o valor postgres no enum, e getAppStorageProvider esta exportado sem chamador. Codigo morto |

## Correcoes de fato que este loop ja produziu

| Afirmacao antiga | Realidade verificada |
|---|---|
| Hash chain Oracle nao ativado | Ativo. ROW_HASH e PREV_HASH gravados em FR_SCORE_SNAPSHOTS e FR_EQUIPMENT_PROFILES, com getLastSnapshotPrevHash lendo o elo anterior. Falta apenas o teste de adulteracao |
| Operador e revisor nao tem visao de frota | O backend ja autoriza os dois em GET /api/equipment (equipment.ts:48). O bloqueio e so o frontend: a rota /fleet e RURAL_USER-only (App.tsx:119-126) |
| phash duplicado em camadas | Continua mock. evidence.ts:174 gera mock-phash a partir do hash do uploadId, nao da imagem. PHASH_DUPLICATE nunca e produzido em runtime |
| Divergencia checklist x visao | Vem pronta do Gemini (format-b.ts:104). O backend nao compara |
| Assinatura Ed25519 entregue no D5 | O codigo existia mas o caminho de chave do .env estava quebrado. So funcionou depois da correcao de hoje |

## Decisoes fechadas

| # | Decisao | Resposta |
|---|---|---|
| Q-1 | Commit e push por slice | Autorizado |
| Q-2 | Onde fica o tracker | Local, em markdown. Sem issues no GitHub |
| Q-3 | Scheduler de selo | Interno do processo, com env gate |
| Q-5 | Kit FIAP Sprint 3 | Fora de escopo. Sprint 3 entregue, foco no app |
| Q-6 | Frota por papel | Operador e revisor veem. Revisor ve a frota de cada cliente |

## Pendente de decisao

| # | Decisao | Impacto |
|---|---|---|
| Q-4 | Ordem final das slices depois de S4 | Baixo, eu sigo a ordem do board |
| Q-7 | Trocar o default de modelo no AGENTS.md global para deepseek-v4.1-flash | Baixo, mexe em 4 clientes via sync:agent-instructions. Nao e critico para a demo |

## Risco principal

RESOLVIDO em 2026-09-14. O E2E autenticado nao depende mais de sessao de browser logada: a sessao
e criada via Clerk Backend API (`POST /v1/sessions` + `POST /v1/sessions/:id/tokens` -> JWT como
Bearer) e revogada no fim. Com isso o ciclo de foto foi provado ponta a ponta contra a EC2 real
(sign-upload -> PUT direto no S3 -> confirm -> DONE -> signed-url), sem digitar senha.

O T3 preview continua indisponivel neste ambiente; para QA visual autenticado, usar o Chrome do
usuario com as contas ja logadas.

## Deploy AWS da demo (2026-09-14)

- URL publica: `http://98.93.129.230/` (EC2 `i-08a0537fbe5263d61`, t3.micro, Docker 25).
- API `:4000` atras do nginx do container web; `/api/health` e `/api/health/oracle` verdes
  (`oracle=ok`, `appSchemaTables=32`).
- Storage: S3 real no bucket privado `sompo-demo-assets-767280176506-20260901` (us-east-1) via
  presigned URL; credenciais do container vindas do `LabInstanceProfile` (IMDS hop limit = 2).
- Worker in-process de evidencias ligado (`EVIDENCE_WORKER_ENABLED=1`).
- Receita, pegadinhas e evidencias: `docs/runbooks/deploy-aws-demo.md` (secao "Registro do deploy real").
