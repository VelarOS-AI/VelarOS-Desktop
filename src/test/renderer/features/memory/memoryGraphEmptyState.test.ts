/**
 * @test-meta
 * title: memory graph empty state
 * summary: Renderer memory graph keeps a dedicated empty state page and a fixed memory-page palette.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

const GraphSource = readFileSync('src/renderer/src/features/memory/graph/MemoryGraph.tsx', 'utf8')
const GraphConstantsSource = readFileSync(
  'src/renderer/src/features/memory/graph/constants.ts',
  'utf8'
)
const GraphRuntimeStylesSource = readFileSync(
  'src/renderer/src/features/memory/graph/MemoryGraphStyles.tsx',
  'utf8'
)
const GraphStylesSource = readFileSync(
  'src/renderer/src/styles/features/memory/MemoryGraph.module.css',
  'utf8'
)
const ChatStylesSource = readFileSync(
  'src/renderer/src/styles/features/memory/MemoryGraphChat.module.css',
  'utf8'
)
const RecordListStylesSource = readFileSync(
  'src/renderer/src/styles/components/business/memory/MemoryRecordList.module.css',
  'utf8'
)
const ThemeLightSource = readFileSync('packages/ui/src/styles/tokens/theme-light.css', 'utf8')

function readCssRuleBody(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = source.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `Missing CSS rule for ${selector}`)
  return match.groups.body
}

function readLastCssRuleBody(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const matches = [...source.matchAll(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'gu'))]
  const match = matches.at(-1)

  assert.ok(match?.groups?.body, `Missing CSS rule for ${selector}`)
  return match.groups.body
}

function escapedPattern(value: string): RegExp {
  return new RegExp(value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'iu')
}

test('memory graph renders empty copy through a dedicated centered state layer', () => {
  assert.match(GraphSource, /renderGraphState/u)
  assert.match(GraphSource, /styles\.emptyState/u)
  assert.match(GraphSource, /t\('memoryPage\.graphEmpty'\),\s*'empty'/u)
  assert.match(GraphSource, /t\('memoryPage\.graphInsufficient'\),\s*'empty'/u)

  const stateLayerRule = readCssRuleBody(GraphStylesSource, '.stateLayer')
  const emptyStateRule = readCssRuleBody(GraphStylesSource, '.emptyState')

  assert.match(stateLayerRule, /absolute/u)
  assert.match(stateLayerRule, /inset-0/u)
  assert.match(stateLayerRule, /pointer-events:\s*none/u)
  assert.match(emptyStateRule, /text-muted-foreground/u)
})

test('memory graph highlighted controls follow the app theme color', () => {
  const rootRule = readCssRuleBody(GraphStylesSource, '.root')
  const idleMarkRule = readCssRuleBody(ChatStylesSource, '.chatIdleMarkIcon')
  const sliderThumbRule = readCssRuleBody(
    GraphRuntimeStylesSource,
    '.mg-range::-webkit-slider-thumb'
  )

  assert.match(rootRule, /--memory-page-ui-accent:\s*var\(--primary\)/u)
  assert.match(rootRule, /--memory-chat-idle-mark:\s*var\(--memory-page-ui-accent\)/u)
  assert.match(idleMarkRule, /--memory-chat-idle-mark/u)
  assert.match(idleMarkRule, /var\(--memory-page-ui-accent,\s*var\(--primary,\s*#111111\)\)/u)
  assert.match(sliderThumbRule, /background:\s*var\(--memory-page-ui-accent,\s*var\(--primary,\s*#111111\)\)/u)
  assert.doesNotMatch(idleMarkRule, /#3f9c8b/iu)
  assert.doesNotMatch(sliderThumbRule, /#be3455/iu)
})

test('memory graph detail text wraps without horizontal scrolling', () => {
  const detailBodyRule = readCssRuleBody(GraphStylesSource, '.detailBody')
  const detailSummaryRule = readLastCssRuleBody(GraphStylesSource, '.detailSummary')

  assert.match(detailBodyRule, /overflow-x:\s*hidden/u)
  assert.match(detailSummaryRule, /white-space:\s*pre-wrap/u)
  assert.match(detailSummaryRule, /overflow-wrap:\s*anywhere/u)
  assert.match(detailSummaryRule, /word-break:\s*break-word/u)
})

test('memory graph uses its fixed mixed palette instead of the old blue and teal colors', () => {
  const rootRule = readCssRuleBody(GraphStylesSource, '.root')

  for (const expectedToken of [
    '--memory-page-violet: #7c3aed',
    '--memory-page-rose: #be3455',
    '--memory-page-amber: #b7791f',
    '--memory-page-stone: #57534e',
    '--memory-accent: var(--memory-page-rose)',
  ]) {
    assert.match(rootRule, new RegExp(expectedToken.replace(/[()]/gu, '\\$&'), 'u'))
  }

  assert.match(GraphConstantsSource, /project:\s*\{\s*label:\s*'项目',\s*color:\s*'#7C3AED'/u)
  assert.match(GraphConstantsSource, /about:\s*\{\s*label:\s*'关于我',\s*color:\s*'#BE3455'/u)
  assert.match(GraphConstantsSource, /task:\s*\{\s*label:\s*'任务',\s*color:\s*'#B7791F'/u)
  assert.match(GraphConstantsSource, /session:\s*\{\s*label:\s*'会话',\s*color:\s*'#57534E'/u)
  assert.match(GraphRuntimeStylesSource, /var\(--memory-page-rose,\s*#be3455\)/u)
  assert.match(GraphRuntimeStylesSource, /var\(--memory-page-violet,\s*#7c3aed\)/u)
  assert.match(GraphRuntimeStylesSource, /var\(--memory-page-amber,\s*#b7791f\)/u)

  for (const oldColor of [
    '#5685F0',
    '#3F9C8B',
    'rgba(63,156,139',
    'rgba(106, 156, 235',
    'rgba(137, 184, 255',
    'rgba(158, 227, 255',
    'rgba(183, 240, 205',
  ]) {
    const pattern = escapedPattern(oldColor)
    assert.doesNotMatch(GraphConstantsSource, pattern)
    assert.doesNotMatch(GraphRuntimeStylesSource, pattern)
    assert.doesNotMatch(ChatStylesSource, pattern)
  }
})

test('memory fixed kind and metric accents collapse to the memory accent token', () => {
  for (const token of [
    '--ui-metric-chunks',
    '--ui-metric-kind-user',
    '--ui-metric-kind-project',
    '--ui-metric-kind-task',
  ]) {
    assert.match(ThemeLightSource, new RegExp(`${token}:\\s*var\\(--memory-accent\\);`, 'u'))
  }

  assert.doesNotMatch(ThemeLightSource, /--ui-metric-kind-project:\s*var\(--status-teal\)/u)
  assert.doesNotMatch(ThemeLightSource, /--ui-metric-kind-user:\s*var\(--status-violet\)/u)
  assert.doesNotMatch(ThemeLightSource, /--ui-metric-kind-task:\s*var\(--ui-metric-hot\)/u)

  for (const selector of [
    '.badgeWrap .memoryTag.memoryTagKindSession',
    '.badgeWrap .memoryTag.memoryTagKindUser',
    '.badgeWrap .memoryTag.memoryTagKindProject',
    '.badgeWrap .memoryTag.memoryTagKindTask',
  ]) {
    const rule = readCssRuleBody(RecordListStylesSource, selector)
    assert.match(rule, /background:\s*var\(--memory-accent-soft\)/u)
  }
})
