/**
 * @test-meta
 * title: 聊天运行状态帆船图标
 * summary: 渲染层 · 聊天：验证运行中状态行使用品牌动态小帆船作为左侧状态指示。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererDir, path), 'utf8')
}

test('running inline notice uses the animated tiny Velar sail mark', () => {
  const source = readRendererFile('components/chat/conversation/bubbles/InlineRuntimeNotice.tsx')

  assert.match(source, /import\s+\{\s*VelarSailMark\s*\}\s+from ['"]@components\/brand/u)
  assert.match(source, /displayNotice\.tone === 'running'/u)
  assert.match(source, /className=\{styles\.inlineNoticeSailIcon\}/u)
  assert.match(source, /<VelarSailMark[\s\S]*?size="tiny"[\s\S]*?motion="steady"[\s\S]*?showWindLines=\{false\}/u)
})

test('running inline sail icon keeps the status text layout stable', () => {
  const styles = readRendererFile('styles/components/chat/conversation/bubbles/MessageBubble.module.css')
  const match = styles.match(/\.inlineNoticeSailIcon\s*\{(?<body>[^}]*)\}/u)

  assert.ok(match?.groups?.body, 'expected .inlineNoticeSailIcon rule to exist')
  assert.match(match.groups.body, /width:\s*22px/u)
  assert.match(match.groups.body, /height:\s*22px/u)
  assert.match(match.groups.body, /flex-shrink:\s*0/u)
  assert.match(match.groups.body, /color:\s*var\(--foreground-tertiary\)/u)
  assert.match(styles, /\.inlineNoticeSailIcon\s+:global\(svg\)/u)
})

test('streaming fallback row keeps its local status dot instead of the sail mark', () => {
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const styles = readRendererFile('styles/components/chat/ChatWindow.module.css')

  assert.doesNotMatch(pane, /VelarSailMark/u)
  assert.match(pane, /className=\{styles\.thinkingDot\}/u)
  assert.doesNotMatch(styles, /thinkingSailIcon/u)
  assert.match(styles, /\.thinkingDot\s*\{/u)
})
