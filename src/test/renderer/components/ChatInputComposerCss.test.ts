/**
 * @test-meta
 * title: 聊天输入框激活芯片样式
 * summary: 渲染层 · 聊天输入框：验证激活 chip 保留插件各自颜色，不回落到灰色。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatInputStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/composer/ChatInput.module.css'
)

function readChatInputStyles(): string {
  return readFileSync(ChatInputStylesPath, 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('active composer chips use per-plugin status tokens instead of inheriting default accent', () => {
  const styles = readChatInputStyles()
  const expectedAccents = [
    ['office-document', '--status-blue'],
    ['office-spreadsheet', '--status-green'],
    ['office-presentation', '--status-amber'],
    ['office-pdf', '--status-red'],
    ['office-latex-pdf', '--status-violet'],
    ['widget', '--status-violet'],
    ['permissions', '--status-red'],
    ['goal-mode', '--status-emerald'],
  ] as const

  for (const [pluginId, accent] of expectedAccents) {
    const rule = readRule(styles, `.activePluginChip[data-plugin-id='${pluginId}']`)

    assert.match(rule, new RegExp(accent, 'u'), `${pluginId} chip should use ${accent}`)
  }
})

test('active skill chips and file chips do not force muted gray icon color', () => {
  const styles = readChatInputStyles()
  const activeSkillRule = readRule(styles, '.activeSkillChip')
  const fileChipIconRule = readRule(styles, '.fileChipIcon')

  assert.match(activeSkillRule, /--status-teal/u, 'active skill chips should use teal token')
  assert.doesNotMatch(fileChipIconRule, /text-muted-foreground/u)
})

test('composer textarea uses bold input text', () => {
  const styles = readChatInputStyles()
  const textareaRule = readRule(styles, '.textareaWrapper .textarea')

  assert.match(textareaRule, /font-weight:\s*600\b/u)
})
