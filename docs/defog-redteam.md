> **SUPERSEDED (2026-08-18)** — este red team é do desenho pré-pivô. O pivô fechou em ADR-0001..0003 + `docs/design/contracts-canonicos.md` (Gemini decision maker, score 2 níveis, formato B). Os riscos residuais de infra/operação (SLA de revisão, COI, LGPD, RPO/RTO) seguem válidos como contexto de hardening.

## Residual fog (o que ainda está aberto apesar do defog)

1. **Proveniência dos dados do riskScore.** A fórmula §3.1 soma "vazamento visível +25, manutenção atrasada +20, operador não treinado +15, EPI ausente +15..." — mas não diz de onde vêm esses fatores. Se vêm do checklist binário (P2, auto-declarado pelo operador), o score é 100% self-reported e os `visible_condition_flags` do Gemini são só informativos. Se vêm do Gemini, o princípio #1 está violado. O doc nunca fecha essa proveniência, e o `equipment_match_signal` / `visible_condition_flags` da rubrica Gemini não é cruzado com o checklist em lugar nenhum. Isso é o buraco mais fundo do defog.

2. **P4 "Resultado imediato" (pré-revisão) offline.** O device mostra "score, confiança, classificação, elegibilidade provisória" **sem rede** — mas o motor e o Gemini rodam no backend. Isso implica um segundo motor no device (ou um cálculo local paralelo). Se existe, contradiz "backend é dono absoluto do pipeline"; se não existe, o que exatamente o P4 mostra? Não especificado. E quando o score do backend divergir do P4 local, o usuário vê o quê?

3. **Faixa morta 66–69.** Elegibilidade do selo é `riskScore ≤ 65`; gatilho de revisão humana é `riskScore ≥ 70`. Uma inspeção 66–69 não é elegível, não dispara revisão e não tem estado terminal no state machine (§1.4). Para onde ela vai? `REJECTED` silencioso? Fica em `PROCESSING` para sempre?

4. **Catálogo de equipamentos não modelado.** "Equipamento inexistente → registrado pelo admin via catálogo" e D9 ("catálogo nasce do admin") — mas não existe tabela `equipment_catalog` (make/model) nas 20 tabelas. `equipment.make/model` é texto livre. O "catálogo" do D9 é fictício ou falta no ERD.

5. **Fotos raw × blurred.** "Fotos com placas/rostos desfocados" aparece só no Dossiê público. O S3 guarda a foto **bruta** (com rosto/placa) ou só a desfocada? Quem desfoca (Gemini? job server-side?) e como se verifica? Se a bruta fica retida, é dado pessoal com retenção indefinida. Não endereçado.

6. **RPO/RTO, staging, seed, SLA.** Não há backup/DR (hash chain só vale se o Postgres sobreviver), nem ambiente de staging/seed para demos, nem SLA de revisão humana (backlog → latência do selo), nem custo unitário (Gemini por inspeção × volume) e quem paga.

7. **Anti-fraude GPS é device-vs-device.** "GPS do sidecar diverge do declarado (> Y km)" compara dois valores **gerados pelo mesmo device**. Um mock location consistente (ou operador na fazenda vizinha) não é pego. O modelo tem `farms.lat/lng` — o cruzamento correto (device GPS ≈ farm registrada) não é usado. Y também não é definido.

8. **Relógio do device governa a validade do selo.** `valid_until = occurred_at + 12m`, e `occurred_at` vem do device (offline). Operador com relógio atrasado ganha selo mais longo. Sem validação de skew server-side. Exploit anti-fraude concreto.

9. **`qr_tokens.token uuid UNIQUE` plaintext.** §4.3 diz "o token cru nunca é persistido; só `token_hash`". Mas a tabela `qr_tokens` tem `token uuid UNIQUE` em claro. Vazamento de DB → tokens ativos mintáveis, destruindo a própria justificativa do token opaco. E `seals.token_hash UNIQUE` (um por selo) conflita com `qr_tokens` rotativo (múltiplos por selo).

10. **COI estrutural não prevenido.** A matriz diz "revisor nunca é membro da FARM", mas o modelo não impede: `users.role` é um claim global e um usuário pode ter membership na SOMPO e na FARM. Um revisor com laço na fazenda passa despercebido. O bloco "CONFLITO DE INTERESSES" do dossiê, na real, não é COI — é "risco baixo × evidência fraca", um sinal de qualidade/antifraude. O nome está errado e o COI real não é checado.

## Top riscos (por severidade, com mitigação)

1. **Princípio #1 violado por ambiguidade de proveniência.** `evidenceConfidence` usa "foto por slot good=20/usable=16/poor=6" — e `photo_quality` por slot vem da rubrica **Gemini**. Se a qualidade de foto que desbloqueia o selo é julgada por IA, a IA decide o selo de forma indireta. Mesma coisa para `visible_condition_flags` se alimentar o score. *Mitigação:* fixar contrato de dados — o motor consome **só** checklist + clima + dados determinísticos; `photo_quality`/`visible_condition_flags` do Gemini entram **exclusivamente** como trigger de `needs_human_review` e divergência checklist×Gemini vira gatilho obrigatório de revisão. Se o dono quer Gemini no score, que renomeie o princípio #1 antes do scaffold.

2. **SQL de emissão do selo quebra na re-inspeção.** A TX §4.1 faz `INSERT ... ON CONFLICT (equipment_id, score_snapshot_id) DO NOTHING` com status ACTIVE **depois** do UPDATE de supersede — na ordem errada. O índice parcial `seals_one_active UNIQUE(equipment_id) WHERE status='ACTIVE'` é checado na hora do INSERT (constraint não-deferrable por padrão): com um ACTIVE existente, o INSERT **estoura**, não vira no-op. `ON CONFLICT` no alvo `(equipment_id, score_snapshot_id)` não captura violação do índice parcial. *Mitigação:* `INSERT` como `DRAFT` → `UPDATE` antigo → `SUPERSEDED` → `UPDATE` novo → `ACTIVE`, mesma TX; ou constraint deferrable.

3. **`valid_until` manipulável via relógio do device.** *Mitigação:* `valid_until = min(occurred_at, submitted_at_server) + 12m`; rejeitar/clamp `occurred_at` fora de tolerância (ex. ±24h do server time); registrar ambos.

4. **Dossiê público = lista de alvo de furto.** Marca/modelo/ano/horas + cidade, num QR colado na máquina, para qualquer pessoa escanear. Trator de R$ 500 mil com histórico de manutenção virando guia de roubo (problema real no agro BR). *Mitigação:* revisar o DTO público — esconder horas e modelo exato, ou exigir confirmação/interação, ou só status + série; discutir explicitamente o trade-off de "due diligence do comprador" × "atratividade para furto".

5. **Score auto-declarado sem cross-check.** Operador marca tudo OK → riskScore 30, elegível. A única barreira é review humano (v1). *Mitigação:* divergência entre checklist (operador) e `visible_condition_flags`/`match_signal` (Gemini) como trigger obrigatório de revisão; não confiar na auto-declaração para elegibilidade silenciosa.

6. **Faixa morta 66–69 + threshold incoerentes** (elig ≤65, review ≥70, classificação Moderado até 68). *Mitigação:* centralizar em `motor_config` com **uma** fonte: ou o trigger de review é `riskScore ≥ 65`, ou a elegibilidade é outra; adicionar estado terminal para "não elegível sem trigger" (ex. `CLOSED`/`NOT_ELIGIBLE`) no state machine.

7. **`qr_tokens` em claro + rotação quebrada.** *Mitigação:* `qr_tokens` guarda só `token_hash`; cada QR rotativo tem seu hash; lookup público resolve pelo hash da URL; `seals.token_hash` vira "hash do QR ativo atual" ou sai e fica tudo em `qr_tokens`.

8. **LGPD vs imutabilidade.** Evidência append-only/hash-chain conflita com direito de eliminação (art. 18) e minimização. Fotos com rosto/placa são dados pessoais; Clerk e S3 (região? us-east?) são processadores estrangeiros. *Mitigação:* política de retenção por tabela, DPAs (Clerk, AWS, Google), base legal por finalidade (legítimo interesse/obrigação regulatória SUSEP para o núcleo; consentimento só se necessário), armazenar apenas foto desfocada se possível, e registrar a resposta de LGPD para pedido de "apagar minha conta" de operador com inspeções imutáveis.

9. **Re-upload de foto `FAILED` conflita com `UNIQUE(inspection_id, slot)`.** *Mitigação:* versionar `evidence_assets` (novo row com `upload_id` novo e `supersedes_id`), ou UPDATE in-place com versão, ou remover o partial unique e validar no app.

10. **PWA offline em device rural.** 3 fotos em IndexedDB (quota iOS ~50MB), re-encode via canvas para strip EXIF em Android antigo, `getUserMedia` sem galeria, catálogo de checklist cacheado com skew de versão vs `motor_config`. *Mitigação:* compressão/alvo de tamanho por foto (ex. ≤1.5MB), fallback de captura (`<input capture>` se `getUserMedia` falhar), TTL/versionamento do catálogo no service worker, teste em device real low-end antes de S07.

## Decisões que eu (red team) acho que estão erradas ou subespecificadas

- **D6 (evidenceConfidence)**: a fórmula "desbloqueia o selo" mas depende de `photo_quality` cuja fonte (device × Gemini) não é fixada. É a decisão mais perigosa do doc por parecer resolvida. Precisa dizer: a qualidade de slot é julgada **onde** e por **quem**, e se essa qualidade entra no selo, o princípio #1 precisa ser reescrito.

- **D1 (auto-selo "não na v1")**: defensável, mas "todo selo passa por humano" sem dimensionamento de fila/SLA/capacidade de reviewer. Com auto-selo desligado, o gargalo do produto vira a mesa de revisão. Precisa de volume estimado + SLA + plano de contingência, senão o selo leva semanas.

- **D2 (12m da inspeção)**: ok em si, mas acoplado ao relógio do device (ver risco 3). Decidir também o caso "revisão demorou >12m" (inspeção de 13 meses atrás: selo nasce vencido?).

- **D3 (override do revisor)**: falta quem audita o override. Um único revisor com `override_reason` obrigatório consegue selar máquina ruim. Precisaria de no mínimo flag de auditoria + visibilidade em relatório, ou segundo par para override.

- **D13 (insurance_policies borderline)**: o produtor vê "badge + desconto sugerido de renovação" — sem apólice na v1, é promessa vazia. Ou corta o desconto da v1 (e o produtor perde a principal razão para adotar), ou modela o espelho mínimo. Indecidido = feature fantasma.

- **"CONFLITO DE INTERESSES"**: nome errado (é sinal de qualidade de evidência) e COI real não prevenido estruturalmente. Renomear o bloco e adicionar verificação "revisor com membership FARM / vínculo com a fazenda" como bloqueio de decisão.

- **DATA_ADMIN_DEMO como atribuidor de revisores**: confunde tech admin (que pode resetar sandbox e revogar selos) com o papel de ops de underwriting que gerencia assignments. Separar `SOMPO_ASSIGNMENT_MANAGER` do tech admin, ou aceitar a confluência explicitamente com auditoria.

- **Sem granularidade operador→farm (v1 deliberado)**: "herda todas as farms da FARM org" é provavelmente dealbreaker em fazenda multi-polo real (operador da fazenda A não deveria ver frota da B). Deliberado ≠ aceitável; o dono precisa validar com um cliente real antes de S02.

- **Anti-fraude GPS**: o cruzamento que importa (device GPS ≈ `farms.lat/lng`) não está no spec; o que está (sidecar × declarado) é inócuo. Substituir, não complementar.

- **URLs do dossiê**: três formas no doc (`/seal/:token` na tabela de rotas, `https://<app>/seal/<token>` na jornada, `https://selo.sompo.agro/d/<token>` em §4.3). Unificar antes do S12.

## Check-list para o dono validar antes de prosseguir o scaffold

1. **Fechar a proveniência do score** (pergunta §Residual fog #1): risco e `evidenceConfidence` consomem checklist/clima/dados determinísticos apenas? Onde `photo_quality` e `visible_condition_flags` do Gemini entram? Registrar como ADR antes de S09.

2. **Corrigir a TX de emissão do selo** (INSERT DRAFT → supersede → activate) e **decidir `qr_tokens`**: só hash, e rotação de QR sem quebrar o `token_hash` do seal.

3. **Definir a faixa 66–69**: estado terminal para "não elegível sem trigger" + alinhar elegibilidade (≤65) e trigger de revisão (≥70) em `motor_config`.

4. **Decidir o relógio**: validação de `occurred_at` vs server time; `valid_until` derivado de fonte server-side.

5. **LGPD de ponta a ponta**: base legal por finalidade, política de retenção (incl. fotos raw e `dossier_access_logs`), DPAs com Clerk/S3/Google, resposta ao direito de eliminação frente à imutabilidade. Não é só o D5 do dossiê público.

6. **Fotos**: bruta × desfocada no S3; quem desfoca; retenção; aceitar explicitamente o trade-off do dossiê público × risco de furto.

7. **Dimensionar a revisão humana** (v1 sem auto-selo): volume/dia esperado, nº de reviewers, SLA do selo, backlog. Se não fecha, repensar D1.

8. **Anti-fraude**: adicionar cruzamento device GPS ≈ `farms.lat/lng`; validar `occurred_at`; mock location; divergência checklist×Gemini como trigger. Confirmar que o "assinado" do sidecar tem gestão de chave no device (qual chave, onde, rotação) — hoje é só uma palavra.

9. **Onboarding/catálogo**: modelar `equipment_catalog` (ou assumir texto livre) e fechar quem cria farm/equipamento com qual validação (CNPJ da org bate com a farm?).

10. **Infra**: região do S3, staging + seed, RPO/RTO, e conferir se a enum de `equipment.status` no ERD inclui `SEAL_EXPIRED` (está **fora** do CHECK da §2.2, mas §1.4/§2.5 o adicionam).