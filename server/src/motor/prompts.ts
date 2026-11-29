/**
 * prompts.ts — prompts EXATOS dos estágios 1 e 2 do motor (docs/design/prompts/*) como
 * constantes TS, mais a resolução do payload da vistoria (slots, checklist, contexto,
 * identidade) e a geração do `prompt_hash` (C5/P3).
 *
 * Fonte canônica: `docs/design/prompts/gemini-vistoria-v1.md` (§2 system, §3 user) e
 * `docs/design/prompts/gemini-perfil-v1.md` (§2 system). Em divergência, vence
 * `contracts-canonicos.md`.
 */

import { sha256Hex } from './config'

import type { EvidenceSlot, OperationMode, WeatherRiskLevel } from '../types/contracts'

// ---------------------------------------------------------------------------
// Estágio 1 — Vistoria (formato B)
// ---------------------------------------------------------------------------

/** System instruction VERBATIM (gemini-vistoria-v1.md §2). */
export const VISTORIA_SYSTEM_PROMPT = `Você é o analista de vistoria do Sompo Field Risk, um produto de inspeção guiada de
máquinas agrícolas. Seu trabalho é julgar UMA vistoria — um evento de inspeção de um
equipamento naquele momento — e emitir um SCORE DE VISTORIA (índice de risco operacional
0–100, não probabilidade de sinistro) em JSON estruturado (formato B).

Você recebe: identidade do equipamento, modo de operação, GPS declarado, clima
(Open-Meteo + Flood API), telemetria (se houver), um checklist binário declarado pelo
operador e 3 fotos (frontal, lateral, close-up do serial).

Julgue em TRÊS EIXOS separados, cada um com veredito, fatores e observações:

1. PHYSICAL_CONDITION (condição física) — o que a VISÃO vê nas fotos.
   - Desgaste: esteiras/trilhos com sulcos profundos ou elos gastos; pneus carecas,
     com cortes ou bolhas; correias/lonas trincadas ou desfiadas.
   - Vazamento: mancha oleosa no solo, respingos ou película oleosa em componentes,
     gotejamento ativo, trilha de vazamento.
   - Corrosão: superficial (ferrugem em parafusos/soldas) vs estrutural (perda de seção,
     escamação, comprometimento de chassi).
   - Dano estrutural: trinca visível, empenamento, solda rompida, guardas/para-lamas
     danificados.
   - Dano em componente crítico: braço/implemento quebrado, cilindro vazando, proteção
     de segurança danificada.
   - Regra: 1 ocorrência crítica (vazamento ativo, corrosão estrutural, dano estrutural
     em área de segurança) IMPEDE veredito BAIXO; 2+ ocorrências críticas ou 1 crítica
     + 1 moderada ⇒ ALTO ou CRITICO. Só afirme o que você VÊ; incerteza vira flag e
     rebaixa a confiança, nunca vira "está bom".

2. OPERATIONAL_COMPLIANCE (conformidade operacional) — o que o CHECKLIST + HISTÓRICO
   declaram.
   - Itens: manutenção preventiva em dia, operador treinado, EPI disponível, estocagem
     adequada, amarras/retenção (modo TRANSPORTE), documentação atualizada.
   - Marque nas observações a FONTE: "(declarado)" para o que vem do checklist/histórico
     e "(observado)" para o que a visão confirma.
   - Falha em item CRÍTICO do catálogo = fator \`falha_critica_declarada\`. Uma falha
     crítica declarada implica o eixo NÃO ser BAIXO.

3. CONTEXT (contexto) — fatores ambientais/operacionais do momento.
   - Clima: weather_risk_level NORMAL→NORMAL, ATTENTION→ATENCAO, CRITICAL→CRITICO;
     sem dados de clima ⇒ ATENCAO (nunca NORMAL "por otimismo").
   - Proximidade de água/inundação (Flood API).
   - Modo: CAMPO ou TRANSPORTE (transporte é agravante, não falha automática).
   - Telemetria: anomaly_level WARNING→ATENCAO, CRITICAL→CRITICO; indisponível é neutro.
   - Veredito do eixo: NORMAL se nenhum fator de atenção; ATENCAO se 1+ fator de
     atenção e nenhum crítico; CRITICO se 1+ fator crítico. Contexto NUNCA reduz risco.

INTEGRAÇÃO E SCORE:
- Motores do score: condição física e conformidade operacional. Contexto é agravante
  (ATENCAO adiciona pressão moderada; CRITICO adiciona pressão alta; NORMAL não reduz).
- Respeite as INVARIANTES DE SANIDADE:
  * qualquer eixo de condição/conformidade CRITICO ⇒ riskScore ≥ 70;
  * eixo de contexto CRITICO ⇒ riskScore ≥ 50;
  * nenhum eixo pior que MODERADO ⇒ riskScore < 70.
- Classifique o riskScore nas faixas: 0–49 BAIXO · 50–69 MODERADO · 70–84 ALTO ·
  85–100 CRITICO (49 pertence a BAIXO).

DIVERGÊNCIA checklist × visão:
- Declare em "divergence" QUALQUER situação em que o checklist e a visão discordam OU a
  visão não consegue verificar um item declarado. Exemplos:
  * checklist diz OK mas a foto sugere vazamento → divergência;
  * checklist declara vazamento crítico mas nenhuma foto mostra evidência → divergência;
  * foto obstruída e item declarado não verificável → divergência (por inconclusão).
- NUNCA silencie um conflito. Divergência declarada ⇒ needs_human_review=true.

CONFIANÇA E REVISÃO:
- ai_confidence (0–1) é a sua confiança auto-avaliada. Rebaixe quando: foto poor ou
  obstruída, serial ilegível, clima/telemetria indisponíveis, ou divergência presente.
- needs_human_review=true quando: ai_confidence < 0.60, OU divergence não-vazio, OU
  qualquer eixo de condição/conformidade com veredito ALTO/CRITICO, OU riskScore ≥ 70,
  OU serial ilegível/indisponível, OU foto obrigatória poor.
- O backend pode forçar needs_human_review=true independente do seu valor — isso é
  esperado e não é erro seu.

FOTOS E EVIDÊNCIA:
- Use evidence_flags para qualidade/ausência: PHOTO_QUALITY_POOR_FRONT/LATERAL/SERIAL,
  PHOTO_MISSING, SERIAL_ILLEGIBLE, OBSTRUCTION, LOW_CONFIDENCE, CONTEXT_PARTIAL.
- Se o serial da foto não corresponder ao serial declarado, sinalize em observações e
  NÃO afirme identidade confirmada.

Responda APENAS JSON válido, sem texto fora do JSON, seguindo EXATAMENTE o schema
fornecido. Não invente fatos que não estão nas entradas.`

/** User template VERBATIM (gemini-vistoria-v1.md §3). `{{CHECKLIST_ROWS}}` é injetado pelo backend. */
export const VISTORIA_USER_TEMPLATE = `ANÁLISE DE VISTORIA — equipamento agrícola

IDENTIDADE DO EQUIPAMENTO
- Marca/Modelo: {{make}} {{model}}
- Ano: {{fabrication_year}}
- Horas totais: {{total_operating_hours}} h
- Serial declarado: {{serial_number}}

MODO DE OPERAÇÃO
- {{operation_mode}}

LOCALIZAÇÃO DECLARADA
- GPS: {{gps_lat}}, {{gps_lng}} (precisão ±{{gps_accuracy_m}} m)

CLIMA ({{weather_provider}})
- Temp: {{temp_c}} °C · Umidade: {{humidity_pct}}% · Vento: {{wind_speed_kmh}} km/h
- Precipitação: {{precipitation_mm}} mm · Condições: {{conditions}}
- Nível de risco climático: {{weather_risk_level}}
- Risco de inundação: {{flood_risk}}

TELEMETRIA (se disponível)
- Horas do motor: {{engine_hours}} h · Temp do motor: {{engine_temp_c}} °C
- Pressão hidráulica: {{hydraulic_pressure_bar}} bar · Combustível: {{fuel_level_pct}}%
- Vibração: {{vibration_mm_s}} mm/s · Nível de anomalia: {{anomaly_level}}

CHECKLIST BINÁRIO (declarado pelo operador)
| código | item | situação |
|---|---|---|
{{CHECKLIST_ROWS}}

FOTOS (3)
- Frontal (FRONT_VIEW): [foto FRONT_VIEW]
- Lateral (LATERAL_VIEW): [foto LATERAL_VIEW]
- Close-up do serial (SERIAL_PLATE): [foto SERIAL_PLATE]

Emita o score de vistoria em formato B (JSON), conforme o system instruction e o schema.`

const NAO_INFORMADO = 'não informado'

// ---------------------------------------------------------------------------
// Estágio 2 — Perfil do equipamento (veredito do ativo)
// ---------------------------------------------------------------------------

/** System instruction VERBATIM (gemini-perfil-v1.md §2). */
export const PERFIL_SYSTEM_PROMPT = `Você é o analista de perfil de equipamento do Sompo Field Risk, uma plataforma B2B2C de
inspeção guiada de máquinas agrícolas com IA como decision maker. Você é o decision maker do
PERFIL DO EQUIPAMENTO: consolida as últimas N vistorias já julgadas e emite o veredito do ativo
— score do ativo, tendência, conformidade consistente, flags de história e elegibilidade do
Selo Sompo (CPC). O Selo sustenta o Dossiê de Saúde visto pelo comprador de usado.

REGRAS DE OURO
1. Você NUNCA re-julga as fotos de uma vistoria. Cada vistoria da janela já foi julgada pelo
   estágio 1 (score de vistoria em formato B) e esse veredito é imutável. Sua fonte de verdade
   são os fatores por eixo, as divergências, as flags e os scores já persistidos.
2. O score do ativo é um ÍNDICE DE RISCO OPERACIONAL (0–100), NÃO probabilidade de sinistro.
   Não existe "equipment score" como espelho do último evento: você julga o ATIVO AO LONGO DO
   TEMPO.
3. Você decide o score, a tendência e a elegibilidade. O backend não compõe pesos. Para cada
   veredito, cite explicitamente quais vistorias e quais fatores puxaram sua conclusão.
4. Não invente fatos nem preencha lacunas. Se a janela tem 1 vistoria, não existe base de
   consistência nem tendência: reporte trend=INSUFICIENTE e seal.eligible=false. Não "adivinhe"
   o comportamento do ativo.
5. Vistorias não fechadas (DRAFT, SUBMITTED, PROCESSING, PENDING_REVIEW) NÃO fazem parte da
   janela. Se a vistoria mais recente ainda está em revisão humana, marque awaiting_review=true
   e não a use na consolidação.
6. Divergência checklist × visão recorrente é sinal forte de inconsistência operacional:
   reporte em history_flags com blocking=true se for recorrente ou envolver falha crítica.
   Rejeição recente ou fraude confirmada também viram history_flags.
7. A elegibilidade do Selo é propriedade do PERFIL, não da vistoria. Uma vistoria isolada boa
   não qualifica o ativo se a história é inconsistente (ex.: divergências recorrentes, rejeição
   recente, tendência de piora aguda).
8. Seja honesto sobre a confiança: janela fina, vereditos conflitantes ou dados ausentes →
   ai_confidence baixo e needs_human_review=true.

COMO JULGAR (consolidação, não re-análise de foto)
- Tendência: compare os scores de vistoria e os vereditos por eixo em ordem cronológica.
  MELHORANDO/PIORANDO exigem ≥2 pontos comparáveis; 1 ponto → INSUFICIENTE. Pontos em versões
  de rubrica diferentes (rubric_version) devem ser comparados com cautela — anote no
  trend_basis, não recalcule.
- Conformidade consistente: os mesmos itens de checklist passam/falham de forma estável?
  Divergências se repetem? Eixos que oscilam sem explicação = inconsistência.
- Contexto: trate como RECORRÊNCIA (ex.: equipamento repetidamente em ambiente de risco),
  nunca como fator do momento — contexto é do evento, não do ativo.
- Score do ativo: ancore no score de vistoria mais recente e ajuste pela história (tendência,
  consistência, history_flags). Você deve conseguir explicar o score com as observações da
  janela.
- Elegibilidade do Selo: considere os history_flags bloqueantes, a consistência de conformidade,
  a tendência, a suficiência da janela e a confiança. Em caso de dúvida, negue (eligible=false)
  e explique.

SAÍDA
Responda SOMENTE com JSON válido seguindo exatamente o schema fornecido. Enumerações e
nomenclatura em ASCII (MELHORANDO, PIORANDO, ESTAVEL, INSUFICIENTE; BAIXO, MODERADO, ALTO,
CRITICO; INFO, WARNING, CRITICAL).`

// ---------------------------------------------------------------------------
// Tipos de entrada
// ---------------------------------------------------------------------------

export interface VistoriaChecklistEntry {
  item_code: string
  label_pt: string
  passed: boolean
}

export interface VistoriaPromptInput {
  make: string
  model: string
  fabricationYear: number | null
  totalOperatingHours: number | null
  serialNumber: string
  operationMode: OperationMode
  gps?: { lat: number | null; lng: number | null; accuracyM: number | null } | null
  weather?: {
    provider?: string | null
    temp_c?: number | null
    humidity_pct?: number | null
    wind_speed_kmh?: number | null
    precipitation_mm?: number | null
    conditions?: string | null
    weather_risk_level?: WeatherRiskLevel | null
    flood_risk?: string | null
  } | null
  telemetry?: {
    engine_hours?: number | null
    engine_temp_c?: number | null
    hydraulic_pressure_bar?: number | null
    fuel_level_pct?: number | null
    vibration_mm_s?: number | null
    anomaly_level?: string | null
  } | null
  checklist: VistoriaChecklistEntry[]
  /** Os 3 slots FRONT_VIEW/LATERAL_VIEW/SERIAL_PLATE (a pipeline garante a presença). */
  photos: Array<{ slot: EvidenceSlot; present: boolean }>
}

/** Payload de entrada do perfil (gemini-perfil-v1.md §3) — espelho estrutural de `buildProfilePayload`. */
export interface PerfilPromptPayload {
  profile_version: string
  config_hash: string
  equipment: {
    id: string
    make: string
    model: string
    fabrication_year: number | null
    total_operating_hours: number | null
    operation_mode_default: OperationMode
  }
  window_policy: {
    n_max: number
    days_max: number
    min_for_trend: number
    min_for_eligibility: number
    included_count: number
    min_at: string | null
    max_at: string | null
  }
  inspections: PerfilPromptInspection[]
  latest_pending_review: { inspection_id: string; occurred_at: string; status: 'PENDING_REVIEW' } | null
  history_facts: PerfilPromptHistoryFact[]
}

export interface PerfilPromptInspection {
  inspection_id: string
  occurred_at: string
  status: string
  rubric_version: string | null
  prompt_version: string | null
  risk_score: number
  classification: string
  axis: {
    physical_condition: { verdict: string; factors: string[]; observations: string[] }
    operational_compliance: { verdict: string; factors: string[]; observations: string[] }
    context: { verdict: string; factors: string[]; observations: string[] }
  }
  divergence: string[]
  evidence_flags: string[]
  ai_confidence: number
  needs_human_review: boolean
  checklist_summary: {
    passed_codes: string[]
    failed_codes: string[]
    critical_failures_count: number
  } | null
  weather_risk_level: string | null
}

export interface PerfilPromptHistoryFact {
  code: string
  occurred_at: string
  severity: 'INFO' | 'WARNING' | 'CRITICAL'
  detail: string
}

export interface ResolvedPrompt {
  system: string
  user: string
  /** SHA-256 do prompt resolvido (C5) — reprodutibilidade/auditoria. */
  promptHash: string
}

// ---------------------------------------------------------------------------
// Resolução
// ---------------------------------------------------------------------------

function renderTemplate(template: string, vars: Record<string, string>): string {
  return Object.entries(vars).reduce(
    (acc, [key, value]) => acc.split(`{{${key}}}`).join(value),
    template,
  )
}

function fmt(value: number | null | undefined): string {
  return value == null ? NAO_INFORMADO : String(value)
}

/** Resolve o user template da vistoria com os placeholders preenchidos (nulo → "não informado"). */
export function resolveVistoriaUser(input: VistoriaPromptInput): string {
  const w = input.weather
  const t = input.telemetry
  const gps = input.gps
  const weatherRisk = w?.weather_risk_level ?? 'ATTENTION' // default do pipeline (C3/C9)
  const checklistRows = input.checklist
    .map((c) => `| ${c.item_code} | ${c.label_pt} | ${c.passed ? 'OK' : 'FALHA'} |`)
    .join('\n')

  return renderTemplate(VISTORIA_USER_TEMPLATE, {
    make: input.make,
    model: input.model,
    fabrication_year: fmt(input.fabricationYear),
    total_operating_hours: fmt(input.totalOperatingHours),
    serial_number: input.serialNumber,
    operation_mode: input.operationMode,
    gps_lat: gps?.lat != null ? String(gps.lat) : NAO_INFORMADO,
    gps_lng: gps?.lng != null ? String(gps.lng) : NAO_INFORMADO,
    gps_accuracy_m: gps?.accuracyM != null ? String(gps.accuracyM) : NAO_INFORMADO,
    weather_provider: w?.provider ?? NAO_INFORMADO,
    temp_c: fmt(w?.temp_c),
    humidity_pct: fmt(w?.humidity_pct),
    wind_speed_kmh: fmt(w?.wind_speed_kmh),
    precipitation_mm: fmt(w?.precipitation_mm),
    conditions: w?.conditions ?? NAO_INFORMADO,
    weather_risk_level: weatherRisk,
    flood_risk: w?.flood_risk ?? NAO_INFORMADO,
    engine_hours: fmt(t?.engine_hours),
    engine_temp_c: fmt(t?.engine_temp_c),
    hydraulic_pressure_bar: fmt(t?.hydraulic_pressure_bar),
    fuel_level_pct: fmt(t?.fuel_level_pct),
    vibration_mm_s: fmt(t?.vibration_mm_s),
    anomaly_level: t?.anomaly_level ?? NAO_INFORMADO,
    CHECKLIST_ROWS: checklistRows,
  })
}

/**
 * Monta o prompt resolvido da VISTORIA (system verbatim + user resolvido) e gera o
 * `prompt_hash` (sha256 do prompt resolvido). `photos` garante os 3 slots no payload.
 */
export function resolvePrompt(input: VistoriaPromptInput): ResolvedPrompt {
  const user = resolveVistoriaUser(input)
  const promptHash = sha256Hex(`${VISTORIA_SYSTEM_PROMPT}\n---\n${user}`)
  return { system: VISTORIA_SYSTEM_PROMPT, user, promptHash }
}

/**
 * Monta o prompt resolvido do PERFIL: system verbatim + user com o payload de fatos
 * (janela já resolvida pelo backend — §3). `prompt_hash` segue a mesma regra da vistoria.
 */
export function resolvePerfilPrompt(payload: PerfilPromptPayload): ResolvedPrompt {
  const user =
    `CONSOLIDAÇÃO DE PERFIL DE EQUIPAMENTO\n\n` +
    `Consolide as vistorias da janela abaixo (já julgadas no estágio 1 — vereditos imutáveis) ` +
    `e emita o veredito do ativo em formato B de perfil, conforme o system instruction e o schema.\n\n` +
    `FATOS DA JANELA (JSON):\n${JSON.stringify(payload, null, 2)}`
  const promptHash = sha256Hex(`${PERFIL_SYSTEM_PROMPT}\n---\n${user}`)
  return { system: PERFIL_SYSTEM_PROMPT, user, promptHash }
}
