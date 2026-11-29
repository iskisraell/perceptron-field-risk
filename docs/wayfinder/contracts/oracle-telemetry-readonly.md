# Contrato P1 — telemetria Oracle read-only

Status: contrato implementado como leitura controlada; crosswalk de produto ainda pendente.

Este artefato prepara o P1 sem inventar colunas que ainda não foram confirmadas no banco legado.

## Fronteiras

- As tabelas legadas de telemetria permanecem somente leitura.
- O produto não grava na fonte Oracle e não copia o dataset bruto para o Postgres.
- A aplicação consulta apenas um vínculo confirmado, uma janela temporal limitada e agregados mínimos.
- A telemetria é contexto operacional/evidência; não cria um terceiro score de risco.
- A demo deve informar que os dados são externos, reais anonimizados, rodoviários, históricos/replay e não capturados pelo aplicativo.

## Crosswalk obrigatório

`equipment.id` só pode ser associado a uma linha versionada de `oracle_equipment_crosswalk` com:

- `source_system = ORACLE_LEGACY`;
- `FROTA_ID` obrigatório e `CONTRATO_ID`/`CLIENTE_ID` opcionais;
- vigência (`valid_from`, `valid_to`);
- confiança entre 0 e 1;
- `PENDING`, `CONFIRMED`, `EXPIRED` ou `CONFLICT`;
- justificativa auditável.

Nome, modelo, placa ou serial sintético nunca confirmam o vínculo automaticamente.

## Proveniência mínima

O DTO deve carregar `source`, `sourceType`, `capturedAt`, `period`, `anonymized`, `replay`, `quality`, `mappingStatus` e granularidade geográfica. Para esta demo, `sourceType=real_anonymized_external`, `replay=true` e granularidade no máximo agregada por rota/município/estado.

## Estado da implementação

O inventário confirmado encontrou `TB_CONTRATO_EVENTO` como tabela agregada utilizável, com `FROTA_ID`, `CONTRATO_ID`, `PERIODO_INICIO`, `PERIODO_FIM`, `EVENTO_DISTANCIA_KM`, `EVENTO_TEMPO_HORAS` e `QTDE_EVENTOS`. O reader em `server/src/telemetry/oracle-reader.ts` consulta somente agregados parametrizados, sem coordenadas e sem writes.

O endpoint `GET /api/equipment/:id/telemetry` aplica o escopo do equipamento e retorna `MAPPING_PENDING` quando não existe crosswalk confirmado. O crosswalk pode ser fornecido por configuração externa autorizada em `ORACLE_EQUIPMENT_CROSSWALK_JSON`; o default é vazio. Nome, modelo e serial nunca fazem o casamento automaticamente.

O driver Oracle já está instalado e testado, mas o backend inteiro continua em Drizzle/Postgres. O gate de cutover permanece: crosswalk autorizado, adapter de persistência dual-target, comparação de respostas e rollback ensaiado.
