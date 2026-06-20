/**
 * @test-meta
 * title: 系统固定强调色收敛
 * summary: 渲染层 · 主题：常驻系统入口不再使用固定青绿强调色。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

function readCssRuleBody(source: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = source.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `Missing CSS rule for ${selector}`)
  return match.groups.body
}

test('workspace project tag uses primary-derived system accent', () => {
  const source = readFileSync(
    'src/renderer/src/styles/components/business/workspace/WorkspaceSessionControl.module.css',
    'utf8'
  )
  const rule = readCssRuleBody(source, '.sourceTagProject')

  assert.match(rule, /var\(--status-blue/u)
  assert.doesNotMatch(rule, /status-teal|status-emerald/u)
})

test('workspace topbar frame rail uses primary-derived system accent', () => {
  const source = readFileSync(
    'src/renderer/src/styles/components/business/topbar/TopBarControlFrame.module.css',
    'utf8'
  )
  const rule = readCssRuleBody(source, '.frameAccent::before')

  assert.match(rule, /var\(--primary/u)
  assert.doesNotMatch(rule, /status-green|#45a66a|69,\s*166,\s*106/u)
})

test('chat space dock active marks use primary-derived system accent', () => {
  const source = readFileSync(
    'src/renderer/src/styles/features/chat/ChatSpaceSwitcher.module.css',
    'utf8'
  )
  const dockHandleRule = readCssRuleBody(source, ".root.root[data-variant='dock']::before")
  const activeSegmentRule = readCssRuleBody(source, '.segmentActive')

  assert.match(dockHandleRule, /background:\s*color-mix\(in srgb,\s*var\(--primary/u)
  assert.match(activeSegmentRule, /background:\s*color-mix\(in srgb,\s*var\(--primary/u)
  assert.match(activeSegmentRule, /inset 0 0 0 1px color-mix\(in srgb,\s*var\(--primary/u)
  assert.match(activeSegmentRule, /inset 0 -2px 0 color-mix\(in srgb,\s*var\(--primary/u)
  assert.doesNotMatch(dockHandleRule, /background:\s*color-mix\(in srgb,\s*var\(--foreground/u)
})

test('startup active session dot uses primary-derived system accent', () => {
  const source = readFileSync('src/renderer/src/styles/entry/base/startup-part-1.css', 'utf8')
  const rule = readCssRuleBody(source, '.appStartupSessionDot')

  assert.match(rule, /var\(--primary/u)
  assert.doesNotMatch(rule, /#45a66a|69,\s*166,\s*106/u)
})

test('chat empty-state neutral prompt badge uses primary-derived system accent', () => {
  const source = readFileSync(
    'src/renderer/src/styles/components/chat/panes/EmptyState.module.css',
    'utf8'
  )
  const rule = readCssRuleBody(source, '.promptToneViolet')

  assert.match(rule, /var\(--status-blue/u)
  assert.doesNotMatch(rule, /status-violet/u)
})
