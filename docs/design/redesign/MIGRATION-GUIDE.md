# Guia de migração do redesign Sompo Field Risk

> Documento operacional para os agentes do workflow. Leia antes de tocar em qualquer
> componente ou página. A fonte da marca é `docs/design/redesign/` e `src/index.css`.

## Objetivo

Trocar a base FIAP (dark `#1C1C1C`, magenta `#ED1165`, Montserrat, zero radius) pela
marca Sompo (vermelho `#DF082A`/`#D4032F`, Open Sans, cápsulas e raios arredondados,
tema claro padrão com modo escuro). Migrar todo o CSS por página para Tailwind CSS v4
e adicionar microinterações com Motion (`motion/react`). Copy humanizada em pt-BR.

## Tokens Tailwind (o que usar no lugar das cores FIAP)

Todas as classes utilitárias do design system já existem em `src/index.css`. Use:

| Antes (FIAP) | Depois (Tailwind) | O que é |
|---|---|---|
| `var(--bg)` | `bg-canvas` | fundo da página |
| `var(--bg2)` | `bg-surface-subtle` | superfície alternativa |
| `var(--surface)` | `bg-surface` | cards / superfícies |
| `var(--text)` | `text-ink` | texto principal |
| `var(--body)` | `text-ink` | texto principal |
| `var(--muted)` | `text-ink-muted` | texto secundário |
| `var(--line)` | `border-line` | bordas |
| `var(--accent)` | `bg-brand-site` / `text-brand` | vermelho da marca |
| `var(--green)` | `text-success` / `bg-success-soft` | estado ok |
| `#facc15` | `text-warning` / `bg-warning-soft` | estado atenção |
| `#f87171` | `text-danger` / `bg-danger-soft` | estado crítico |
| `var(--font)` | (default `font-sans` = Open Sans) | tipografia |

Raios: `rounded-[10px]` (controle), `rounded-[15px]` (card), `rounded-full` (cápsula/pill).
Sombras: `shadow-card` e `shadow-hover`.

## Primitivas de UI prontas (`src/components/ui/`)

Use estas primitivas em vez de recriar. APIs estáveis:

- **Button** `{variant: 'primary'|'outline'|'ghost', size, to?, ...buttonProps}`. `primary` é a cápsula vermelha.
- **Card** `{hover?, className, ...divProps}`. `hover` dá o lift sutil.
- **Chip** `{tone: 'red'|'amber'|'green'|'neutral'|'brand', children}`. Pill de estado.
- **Input** / **Select** / **FieldLabel** `{label, children}`. Campos de formulário.
- **ScoreRing** `{score, size?, caption?}`. Anel de score animado (conta e desenha). Substitui `score-gauge`.
- **SealMark** `{active?, size?}`. O Selo Sompo (círculo com check).
- **ThemeToggle** — botão de tema (já integrado no Header).
- **PageHeader** `{eyebrow?, title, meta?, actions?}`. Cabeçalho padrão de página.
- **Reveal** `{delay?, className?}`. Wrapper de entrada (fade+slide) para cascata.
- **StatusBadge** / **EquipmentStatusBadge** / **InspectionStatusBadge** / **SealStatusBadge** — badges de status (antigo `fleet/status-badge.tsx`).
- **TrendBadge** `{trend}` — tendência do perfil (antigo `fleet/trend-badge.tsx`).

## Copy humanizada

- Tudo em pt-BR, frases curtas, verbo no início quando possível.
- **NUNCA usar travessão (—)** nem hífen como travessão. Usar ponto ou vírgula.
- Humanizar tudo, inclusive telas do analista e do console. Evitar jargão de contrato
  (RURAL_USER, formato B, ai_confidence) na superfície.
- Strings compartilhadas em `src/lib/copy.ts`. Rótulos de estado/classificação/tendência
  vêm de `src/lib/format.ts` (`classificationLabel`, `trendLabel`, `formatDate` etc.).
- Títulos em sentence case.

## Checklist por arquivo

1. Remova o `import './xxx.css'` (por página) e `import '../xx/xx.css'` (por componente).
2. Substitua as classes antigas por utilitários Tailwind ou pelas primitivas `ui/`.
3. Preserve as APIs exportadas (props e tipos) para não quebrar consumidores.
4. Use `dark:` para diferenças de tema quando necessário (ex.: superfícies, texto). Ex.:
   `bg-surface dark:bg-surface` não muda nada, mas `text-ink dark:text-ink` idem. Para
   cores de marca que NÃO mudam com o tema, não use `dark:`.
5. Motion: use `Reveal` para entradas em cascata, `ScoreRing` para scores, `motion.div`
   para microinterações pontuais. Nada exagerado.
6. **Ao terminar de migrar todos os consumidores de um CSS, DELETE o arquivo .css.**
7. Não toque em `server/`. Preserve a funcionalidade atual, inclusive o S16 de gestão
   de clientes (`src/components/admin/clients-section.tsx` e seções do `Admin.tsx`).
8. Mantenha IDs de testes/ARIA e os `aria-label` existentes. Não troque textos que o
   backend valida (isso não existe na UI, mas preserve os enums em ASCII).

## Referência visual

O protótipo em `docs/design/redesign/prototype.html` mostra o destino visual:
header com logo + divisor vermelho, cards com raio 15px, ScoreRing como hero,
Chips de estado em pill, fila do revisor em duas colunas, dossiê isolado.
