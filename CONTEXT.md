# CONTEXT.md — Sompo Field Risk

Seguro rural · inspeção guiada de máquinas agrícolas · score de risco explicável · Selo Sompo (CPC — Certificado de Procedência e Conservação) para o mercado de revenda. Produto B2B2C equipment-first.

## Language

### Score

**Score de vistoria**:
Índice composto de **risco operacional do evento de inspeção** (0–100). Julga a condição daquele equipamento **naquele momento**, em três eixos: **condição física** (o que a visão vê nas fotos), **conformidade operacional** (checklist + histórico) e **contexto** (clima, geo, telemetria, modo de uso). **Não é probabilidade de sinistro** — é um indicador de julgamento. Efêmero por natureza; insumo do perfil do equipamento.
_Avoid_: riskScore, nota, "índice de risco" sozinho, "score de equipamento"

**Perfil do equipamento**:
Índice composto de **risco do ativo ao longo do tempo** (0–100 + tendência). Consolida as **últimas N vistorias** (scores, fatores, evidências, checklist, história) num veredito do equipamento: score atual, tendência (melhorando/piorando), conformidade consistente, elegibilidade do Selo. É o que sustenta o **Selo Sompo** e o score-over-time visto pelo comprador.
_Avoid_: "equipment score" no sentido do protótipo (era só o espelho do último evento — rejeitado)

### Vistoria

**Vistoria**:
Evento guiado offline-first: contexto (modo/GPS/clima) + checklist binário + 3 fotos (frontal, lateral, close-up serial). Fonte de um score de vistoria.
_Avoid_: inspection event (nome da GOD table do protótipo)

### Operação em campo

**Operação**:
Atividade realizada por um operador em um equipamento, iniciada por uma vistoria obrigatória e encerrada quando o trabalho termina. Uma operação pode ser pausada e retomada sem transformar a vistoria em outro tipo de registro.
_Avoid_: usar “turno” como nome canônico; “turno” pode ser usado na conversa, mas o produto chama o fluxo de operação.

**Modo de operação**:
Classificação do contexto da vistoria, como campo ou transporte. Não é a sessão de trabalho: uma operação pode ter um modo, enquanto a sessão representa o período completo entre abertura e finalização.
_Avoid_: usar `OperationMode` para representar o turno ou o ciclo de vida da operação.

**Operador de campo**:
Pessoa que executa a atividade na fazenda e opera o equipamento. Não é necessariamente o produtor dono ou gestor da fazenda.
_Avoid_: produtor, proprietário, usuário rural como sinônimos.

**Produtor**:
Pessoa responsável por gerir a fazenda, a frota e as decisões operacionais do cliente rural. Pode acompanhar os resultados da operação, mas não substitui o operador que executou a atividade.

**Horímetro medido**:
Leitura do contador de horas do próprio equipamento, comparada entre o início e o fim da operação. É diferente do tempo ativo calculado pelo aplicativo e de uma duração agregada de telemetria.
_Avoid_: chamar tempo de sessão ou duração estimada de “horímetro”.

**Previsibilidade da frota**:
Capacidade de saber quais equipamentos estão ativos, em que condição se encontram, quanto foram utilizados, quais alertas exigem ação e como esses sinais tendem a evoluir.

**Alerta operacional**:
Fato contextual que exige atenção ou ação — por exemplo, equipamento fora da cerca operacional, condição climática adversa ou leitura inconsistente. Um alerta não é, por si só, acusação de fraude nem um novo score.

**Cerca operacional**:
Área aprovada para a operação de um equipamento em uma fazenda. Pode ser diferente do limite fundiário da propriedade e deve ser entendida como regra operacional, não como prova automática de propriedade ou fraude.

### Eixos do score de vistoria

**Condição física**:
O que a visão (Gemini) avalia nas fotos: dano, desgaste, vazamento, corrosão. Eixo do score de vistoria.

**Conformidade operacional**:
O que o checklist + histórico avaliam: manutenção, EPI, estocagem, transporte, documentação. Eixo do score de vistoria.

**Contexto**:
Fatores ambientais/operacionais: clima (Open-Meteo), geolocalização, telemetria, modo de uso. Eixo do score de vistoria.

### Selo

**Selo Sompo (CPC)**:
Certificado derivado, imutável e assinado, emitido a partir de um perfil de equipamento qualificado. Materializado por QR → Dossiê de Saúde para o mercado de revenda.

**Dossiê de Saúde**:
Página pública LGPD-filtrada acessada por QR com o histórico do equipamento (score-over-time, inspeções, selo). Para o comprador de usado, sem conta.

### Decisor e guarda

**Gemini**:
O modelo de visão/língua que é o **decision maker**: julga cada vistoria (score de vistoria) e consolida o perfil do equipamento a partir das últimas vistorias. Decide o score; não detém fatos duros.

**Guardião de fatos (backend)**:
Camada que veta por **fato binário**, independente do julgamento do Gemini: anti-fraude (phash duplicado, GPS divergente, serial não autêntico), sanidade (score fora de 0–100, JSON inválido), estado (idempotência, imutabilidade, máquina de estados, hash chain). Guarda também o **conflito**: divergência checklist × evidência visual → revisão humana, nunca decisão silenciosa.

## Flagged ambiguities

- **"Score" sozinho é ambíguo**: sempre dizer **score de vistoria** (evento) ou **perfil do equipamento** (ativo). O protótipo chamava ambos de `riskScore`/`latestRiskScore` — aposentados.
- **"Motor"**: no rebuild não é mais um motor determinístico que calcula o score — é o **fluxo analítico Gemini** (rubrica + prompt + structured output). Manter "motor" para o pipeline de análise como um todo; o cálculo de regras do protótipo morreu.
- **"Elegível para o Selo"** é propriedade do **perfil do equipamento** (não da vistoria). Uma vistoria pode ter score bom e ainda assim o perfil não qualificar (ex.: inconsistência histórica).
- **"Turno" e "operação"**: o negócio pode dizer turno, mas o termo canônico do produto é **operação** — a atividade completa entre a vistoria de abertura e a finalização, com possíveis pausas.
- **"Operação" e "modo de operação"**: operação é a sessão de trabalho; modo de operação é o contexto `CAMPO`/`TRANSPORTE` da vistoria. Eles não são a mesma entidade.
- **"Horímetro" e "tempo ativo"**: horímetro é a leitura do contador do equipamento; tempo ativo é a duração calculada pelo aplicativo. Se a leitura não existir, o produto deve dizer que se trata de tempo estimado.
- **"Fora da cerca" e "fraude"**: uma posição fora da cerca operacional é um fato para alerta e investigação, não uma conclusão de fraude.

## Example dialogue

**Dev**: Por que o score da vistoria de hoje foi 62 se o equipamento estava com o checklist todo OK?

**Domain expert**: Porque o score de vistoria é o risco operacional **daquele momento**. O checklist dizia OK, mas a visão do Gemini encontrou desgaste na esteira (condição física) e o contexto tinha chuva forte prevista perto de água. Dois dos três eixos puxaram o score. O perfil do equipamento, que olha as últimas 5 vistorias, ainda está "MODERADO" com tendência de piora — então o perfil não está elegível para o Selo, mesmo com uma vistoria isolada boa.

**Dev**: Então o comprador que escaneia o QR vê o perfil, não a última vistoria?

**Domain expert**: Exato. O Dossiê de Saúde mostra o perfil do equipamento: score atual, a tendência, o histórico de conformidade e o selo. A vistoria individual é o insumo; o perfil é o veredito do ativo que sustenta o Selo Sompo.
