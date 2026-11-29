# Loop de execucao — Sompo Field Risk

Arquivo de controle do loop de orquestracao. O orquestrador le este arquivo no inicio de cada iteracao, executa um passo, atualiza a secao Estado e a secao Diario, e so para em gate humano ou bloqueio real.

Baseline desta criacao: `a03166e`, 2026-09-13. Suíte server verde em 185 testes, typecheck do front limpo, nenhum PR aberto.

## 0. Canal e modelo (verificado)

| Item | Valor |
|---|---|
| Agente | `opencode` sempre |
| Modelo | `opencode-go/deepseek-v4.1-flash` sempre |
| Verificacao | `opencode models opencode-go` lista o alias 4.1 (checado em 2026-09-13) |
| Nao confundir com | `opencode-go/deepseek-v4-flash` e `...-flash-vision-exp` sao modelos diferentes. `opencode-go/deepseek-v4-pro` e o tier pro. |
| Validacao de modelo | `agent_spawn` nao valida nome. Repassa direto para `opencode run --model`. Alias inexistente falha silencioso ou usa fallback. |
| Permissoes | `readonly=false`, `safemode=false`. O escopo vem do prompt, nunca da flag. |
| Plataforma | Windows. `cwd` funciona. Nao usar os pitfalls de WSL das skills. |

## 1. Protocolo do loop

1. Ler a secao 4 (Estado).
2. Se existir slice em `BUILD`, `REVIEW`, `FIX` ou `VERIFY`, retomar pelo campo Proximo passo dessa slice.
3. Senao, escolher a primeira slice `PENDING` cujas dependencias estao `DONE`. Se duas elegiveis tiverem write-set disjunto, rodar em paralelo.
4. Executar as fases na ordem: RESEARCH (opcional) -> BUILD -> REVIEW -> FIX (se houver Critical ou High) -> VERIFY -> REGISTER.
5. VERIFY e sempre executado pelo orquestrador. Relato de subagente nunca conta como verificacao.
6. Atualizar Estado e Diario. Repetir.

O loop para e pede o dono apenas quando: houver decisao de produto sem resposta, faltar credencial ou infra, ou o gate de verificacao falhar duas vezes no mesmo ponto.

## 2. Guardrails de arquitetura

Vem dos ADRs e do CONTEXT.md. Nenhuma slice pode viola-los.

- Gemini decide o score de vistoria e o perfil do equipamento. O backend e guardiao de fatos e nunca recompoe score (ADR-0001, ADR-0002).
- Score sempre qualificado: score de vistoria (evento) ou perfil do equipamento (ativo). Nunca usar score solto.
- Formato B estruturado com fatores por eixo, divergencias e confianca (ADR-0003).
- Oracle-only. Sem `pg`, sem `drizzle`. `APP_DB_PROVIDER` default `oracle` (ADR-0005).
- Divergencia checklist x visao sempre vira revisao humana, nunca decisao silenciosa.
- Selo v1 e 100% humano. Auto-selo e pos-v1.
- Telemetria Oracle entra como contexto externo anonimizado. Nunca terceiro score, nunca dado agricola do app.
- Offline-first: nenhuma mudanca pode bloquear a conclusao de uma vistoria.
- LGPD: strip de EXIF no device, dossie publico minimo, retencao cerca de 12 meses.
- Evidencia imutavel, append-only, com hash chain.
- Vocabulario segue `CONTEXT.md`. Proibido como canonico: `riskScore` isolado, `turno`, `equipment score`, `inspection event`.

## 3. Contrato de prompt dos subagentes

Todo `agent_spawn` declara:

1. Objetivo em uma frase.
2. Checkout e cwd exatos.
3. Allowlist de arquivos que pode tocar.
4. Base SHA.
5. Operacoes proibidas (editar, migrar, seedar, SQL mutavel, commit, push, comentar).
6. Criterio de verificacao que o agente deve rodar.
7. Formato de saida.
8. Exigencia de evidencia: toda afirmacao precisa de file:line ou comando mais saida. Self-report sem evidencia e rejeitado.

Regras de paralelismo: pesquisas read-only em paralelo a vontade. Escrita so entre slices com write-set disjunto. Um escritor por arquivo por vez.

## 4. Estado

| Slice | Status | Tipo | Depende de | Write-set |
|---|---|---|---|---|
| S0 Higiene de verdade | PENDING | AFK | — | `.env.example`, `docs/ONBOARDING.md`, `server/src/routes/dossier.test.ts`, `docs/wayfinder/map.md`, issues #18/#19/#20 |
| S1 D5 completa | PENDING | AFK | S0 | `src/pages/Dossier.tsx`, `src/lib/copy.ts`, `server/src/routes/dossier.test.ts` |
| S3 Miniaturas com onError | PENDING | AFK | S0 | `src/components/fleet/equipment-thumbnail.tsx`, `src/lib/inspection-thumbnail.ts` |
| S2 Scheduler de selo | PENDING | AFK | S0, decisao D-3 | `server/src/jobs/expireSeals.ts`, `server/src/lib/seal-expiry.ts`, `server/src/app.ts`, novo modulo de scheduler |
| S5 Antifraude em camadas | PENDING | AFK | S0, pesquisa | `server/src/routes/evidence.ts`, `server/src/motor/guardian.ts`, novo modulo de phash e divergencia |
| S7 Clima e geo | PENDING | AFK | S0 | `server/src/lib/weather.ts`, `server/src/lib/zarc.ts`, `src/components/overview/*`, `src/components/riscos/*` |
| S4 Previsibilidade de frota por papel | BLOCKED | HITL | pesquisa, decisao D-6 | `src/components/fleet/*`, `src/components/shell/nav-config.ts`, rotas do server |
| S6 S3 real e worker | BLOCKED | AFK | credenciais AWS | `server/src/lib/s3.ts`, fila e worker |
| S9 CI/CD e AWS | BLOCKED | AFK | S6 | `.github/workflows/*`, infra |
| S8 Kit FIAP Sprint 3 | BLOCKED | HITL | decisao D-5 | `docs/fiap-sprint3/*`, `output/pdf/fiap-sprint3/*` |

Status possiveis: `PENDING`, `RESEARCH`, `BUILD`, `REVIEW`, `FIX`, `VERIFY`, `DONE`, `BLOCKED`, `HITL`.

## 5. Slices

### S0 — Higiene de verdade

Objetivo: remover do repositorio as afirmacoes que contradizem o codigo, antes de qualquer feature.

Escopo:
1. `.env.example` linha 43 e `docs/ONBOARDING.md` linha 50: trocar `APP_DB_PROVIDER=postgres` por `oracle`, mantendo nota de rollback.
2. `server/src/routes/dossier.test.ts` linha 337: renomear o teste. O comportamento (sem chave, `{keys:[]}`) continua correto. O nome mente depois do D5.
3. `docs/wayfinder/map.md`: reescrever o bloco de estado para 2026-09-13. Remover a afirmacao de que S9 estava pendente, de que Postgres e o dev e de que a Fase 2 esta em andamento.
4. GitHub: conferir #18, #19 e #20 contra o codigo. Fechar as entregues com comentario de evidencia. Reescrever as parciais.

Fora de escopo: mudar comportamento de runtime.

Aceite:
- `rg -n "APP_DB_PROVIDER=postgres"` sem ocorrencia fora de contexto historico.
- `bun run test` no server: 185 verdes.
- `bun run typecheck` na raiz: exit 0.
- `docs/wayfinder/map.md` descreve Oracle-only e o estado D0-D6.
- Issues #18/#19/#20 iguais ao codigo.

Verificacao: orquestrador roda os quatro comandos.

### S1 — D5 completa (CTA de verificacao da assinatura)

Objetivo: o backend ja assina o selo em Ed25519 e ja serve JWKS. A UI do dossie ainda nao usa. Fechar o circulo.

Contexto verificado: `server/src/lib/seal-signing.ts` assina e expoe `getPublicJwks()`. `server/src/routes/dossier.ts:145-149` serve `/api/public-key`. `src/pages/Dossier.tsx` tem `SIGNATURE_VERIFICATION_AVAILABLE = false` com comentario pre-D5. `src/lib/copy.ts:281` tem a copy comentada.

Escopo:
1. Trocar a flag fixa por deteccao real: consultar `/api/public-key` e habilitar o CTA somente quando `keys.length > 0`.
2. Tres estados do CTA: carregando, disponivel, indisponivel. Nunca afirmar autenticidade confirmada quando nao ha chave.
3. Reativar a copy de verificacao em `copy.ts`, removendo o comentario pre-D5.
4. Teste: caso com chave configurada servindo a JWK, e caso sem chave servindo `{keys:[]}`.

Fora de escopo: rotacao de chave, KMS, validacao server-side de assinatura de terceiros.

Aceite: com chave configurada o dossie mostra o CTA e o endpoint devolve a JWK. Sem chave o CTA fica indisponivel e a UI nao promete verificacao. Adulteracao coberta por teste.

### S3 — Miniaturas com onError

Objetivo: miniatura quebrada hoje fica presa em estado de carregamento.

Escopo: tratar falha de carregamento em `equipment-thumbnail.tsx` e `inspection-thumbnail.ts` com fallback explicito e sem loop de retry.

Aceite: URL invalida ou 403 produz fallback visivel, sem "Carregando foto" permanente.

### S2 — Scheduler de selo

Objetivo: selo vence sem ninguem expirar. `server/src/jobs/expireSeals.ts` aborta em `NODE_ENV=production` e nao existe cron.

Escopo:
1. Manter o job CLI para execucao manual.
2. Adicionar caminho agendado no processo do server, com intervalo por env e desligado por default.
3. Aviso de selo vencendo em 30 e 60 dias como sinal de produto, nunca como novo score.
4. Idempotencia: rodar duas vezes nao pode gerar transicao duplicada.

Decisao D-3: interno, Task Scheduler ou Action. Recomendacao: interno do processo com env gate, porque nao depende de infra externa e e testavel.

Aceite: teste red-green para ACTIVE -> EXPIRED respeitando a maquina de estados, e para EXPIRED e SUPERSEDED nao virarem REVOKED. Job manual continua funcionando.

### S5 — Antifraude em camadas

Objetivo: fechar o maior risco de credibilidade do produto.

Contexto verificado nesta sessao:
- phash e mock: `server/src/routes/evidence.ts:174` gera `mock-phash-<hash do uploadId>`.
- divergencia vem do Gemini: `server/src/motor/format-b.ts:104` declara `divergence: z.array(z.string())`. O backend nao compara checklist contra visao.
- hash chain esta ativo: `server/src/motor/index.ts` calcula `rowHash` e `prevHash`; `server/src/lib/oracle-app-store.ts:978` e `:1068` persistem `ROW_HASH` e `PREV_HASH` em `FR_SCORE_SNAPSHOTS` e `FR_EQUIPMENT_PROFILES`; `getLastSnapshotPrevHash` le o elo anterior. A afirmacao da auditoria de 06/09 de que o hash chain nao estava ativado esta desatualizada.

Escopo:
1. phash perceptual real. Verificar a lib no context7 antes de instalar. Nao reinventar DCT a mao.
2. Ligar deteccao de duplicata ao guardiao como fato binario `PHASH_DUPLICATE`.
3. Computar divergencia checklist x visao no backend, comparando as respostas binarias do checklist com o que o Gemini reporta por eixo. Materializar como fato. Nunca alterar o score do Gemini.
4. Teste de adulteracao do hash chain: montar cadeia, adulterar uma linha, provar que a verificacao falha.

Fora de escopo: C2PA (postergado), ML de deteccao de imagem, verificacao de serial contra base externa.

Aceite: duplicata de imagem bloqueia pelo guardiao com evidencia. Divergencia deixa de depender apenas do texto do modelo. Hash chain tem teste de adulteracao.

### S7 — Clima e geo

Objetivo: entregar o eixo de contexto do score de vistoria (issue #11).

Escopo: adapter Open-Meteo conforme `docs/wayfinder/tickets/clima-api-spec.md`, fail-safe para ATTENTION quando faltar dado, sem score paralelo. ZARC e risco hidrico entram como fato de contexto, conforme ADR-0004.

Aceite: sem dado de clima o eixo de contexto vira ATTENTION e nunca NORMAL. Nenhum caminho chama fornecedor com licenca ShareAlike.

### S4 — Previsibilidade de frota por papel

Objetivo: hoje a visao de frota existe para o produtor. Operador de campo e revisor nao tem. Issue #28.

Gate humano D-6: definir o que cada papel ve antes de implementar. Sem isso a slice nao anda.

### S8 — Kit FIAP Sprint 3

Gate humano D-5: decidir se `docs/fiap-sprint3/` e `output/pdf/fiap-sprint3/` entram no repositorio ou saem para pasta de entrega fora do git. A Sprint 3 foi entregue em 04/09 e o material esta nao rastreado.

## 6. Diario de execucao

Uma entrada por iteracao. Nunca reescrever entrada antiga, so acrescentar.

### 2026-09-13 — abertura do loop

- Recon verificado: HEAD `a03166e`, main sincronizada com origin, nenhum PR aberto, suíte server 185/185, typecheck 0.
- `CONTEXT.md` ja existe no repo e esta bom. Nao recriar.
- Modelo corrigido por memoria do Obsidian: `opencode-go/deepseek-v4.1-flash`. Minha primeira checagem olhou o config do cliente em vez do catalogo do provider e concluiu errado.
- Pesquisa A/B despachada no handle `20260913-163303-155da53a`, porem no modelo errado (`v4-flash`). Fica como primeira passada descartavel. Os proximos spawns usam o 4.1.
- Correcao de fato: o hash chain esta ativo e persistido. A auditoria de 06/09 estava desatualizada nesse ponto.
- Nenhuma escrita no repositorio alem deste arquivo.

## 7. Decisoes que precisam do dono

| # | Decisao | Recomendacao | Status |
|---|---|---|---|
| D-1 | Autorizar commit, push e PR por slice | Sim: uma branch e um PR por slice, merge apos review e verificacao | ABERTA |
| D-2 | Autorizar escrita no tracker: fechar ou reescrever #18, #19, #20 e criar as issues das slices | Sim, com evidencia no comentario | ABERTA |
| D-3 | Scheduler de selo: interno, Task Scheduler ou Action | Interno do processo com env gate | ABERTA |
| D-4 | Ordem das slices | S0, S1, S3, S2, S5, S7, depois S4 e infra | ABERTA |
| D-5 | Destino do kit FIAP Sprint 3 | Decidir em S8, nao bloqueia o resto | ABERTA |
| D-6 | O que operador de campo e revisor veem de frota | Precisa da pesquisa e da sua decisao | ABERTA |

