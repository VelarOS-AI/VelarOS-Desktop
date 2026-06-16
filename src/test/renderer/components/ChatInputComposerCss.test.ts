/**
 * @test-meta
 * title: 聊天输入框激活芯片样式
 * summary: 渲染层 · 聊天输入框：背景仍走 CSS token，文字走 tinted surface 前景变量。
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

test('active composer chips keep per-plugin background tokens and use tinted foreground', () => {
  const styles = readChatInputStyles()
  const activeChipRule = readRule(styles, '.activePluginChip')
  const officeDocumentRule = readRule(styles, `.activePluginChip[data-plugin-id='office-document']`)

  assert.match(activeChipRule, /--tinted-surface-fg/u)
  assert.match(activeChipRule, /--composer-plugin-bg/u)
  assert.doesNotMatch(activeChipRule, /--tinted-surface-bg/u)
  assert.match(officeDocumentRule, /--composer-plugin-bg:\s*var\(--status-blue-soft\)/u)
})

test('Office detail plugin rows use semantic colors for hover and Word stays blue', () => {
  const styles = readChatInputStyles()
  const rootRule = readRule(styles, '.root')
  const menuContentRule = readRule(styles, `.composerMenuContent[data-slot='popover-content']`)
  const detailItemRule = readRule(styles, '.composerOfficeDetailItem')
  const detailHoverRule = readRule(styles, '.composerOfficeDetailItem:hover')
  const officeDocumentRule = readRule(
    styles,
    `.composerOfficeDetailItem[data-plugin-id='office-document']`
  )

  assert.match(rootRule, /--chat-input-accent-blue:\s*#2563eb/u)
  assert.match(rootRule, /--chat-input-accent-blue-soft:\s*rgba\(37,\s*99,\s*235,\s*0\.12\)/u)
  assert.match(menuContentRule, /--chat-input-accent-blue:\s*#2563eb/u)
  assert.match(
    menuContentRule,
    /--chat-input-accent-blue-soft:\s*rgba\(37,\s*99,\s*235,\s*0\.12\)/u
  )
  assert.match(detailItemRule, /color:\s*var\(--composer-plugin-fg\)/u)
  assert.match(detailHoverRule, /background:\s*var\(--composer-plugin-bg\)/u)
  assert.match(officeDocumentRule, /--composer-plugin-fg:\s*var\(--chat-input-accent-blue\)/u)
  assert.match(officeDocumentRule, /--composer-plugin-bg:\s*var\(--chat-input-accent-blue-soft\)/u)
})

test('composer add plugin menus use compact panel widths', () => {
  const styles = readChatInputStyles()
  const menuContentRule = readRule(styles, `.composerMenuContent[data-slot='popover-content']`)

  assert.match(menuContentRule, /--chat-input-menu-primary-width:\s*11\.75rem/u)
  assert.match(menuContentRule, /--chat-input-menu-plugin-width:\s*10rem/u)
  assert.match(menuContentRule, /--chat-input-menu-office-detail-width:\s*9rem/u)
})

test('composer plugin menu icons do not render their own background block', () => {
  const styles = readChatInputStyles()
  const pluginIconRule = readRule(styles, '.composerPluginIcon')
  const selectedPluginIconRule = readRule(
    styles,
    `.composerPluginItem[data-selected='true'] .composerPluginIcon`
  )
  const officeDetailIconRule = readRule(styles, '.composerOfficeDetailIcon')
  const selectedOfficeDetailIconRule = readRule(
    styles,
    `.composerOfficeDetailItem[data-selected='true'] .composerOfficeDetailIcon`
  )

  assert.doesNotMatch(pluginIconRule, /background:/u)
  assert.doesNotMatch(selectedPluginIconRule, /background:/u)
  assert.doesNotMatch(officeDetailIconRule, /background:/u)
  assert.doesNotMatch(selectedOfficeDetailIconRule, /background:/u)
})

test('active skill chips and file chips do not force muted gray icon color', () => {
  const styles = readChatInputStyles()
  const activeSkillRule = readRule(styles, '.activeSkillChip')
  const fileChipRule = readRule(styles, '.fileChip')
  const fileChipIconRule = readRule(styles, '.fileChipIcon')

  assert.match(
    activeSkillRule,
    /--status-teal-soft/u,
    'active skill chips should keep teal soft bg'
  )
  assert.match(
    fileChipRule,
    /background:\s*color-mix\(in srgb, var\(--status-blue\) 12%, var\(--card\)\)/u
  )
  assert.match(
    fileChipRule,
    /border:\s*1px solid color-mix\(in srgb, var\(--status-blue\) 28%, transparent\)/u
  )
  assert.match(fileChipIconRule, /color:\s*var\(--status-blue\)/u)
  assert.doesNotMatch(fileChipIconRule, /text-muted-foreground/u)
})

test('composer textarea uses bold input text', () => {
  const styles = readChatInputStyles()
  const textareaRule = readRule(styles, '.textareaWrapper .textarea')

  assert.match(textareaRule, /font-weight:\s*600\b/u)
})

test('virtual paste reference cards keep stable compact sizing', () => {
  const styles = readChatInputStyles()
  const listRule = readRule(styles, '.virtualPasteList')
  const cardRule = readRule(styles, '.virtualPasteCard')
  const titleRule = readRule(styles, '.virtualPasteTitle')

  assert.match(listRule, /padding-inline:\s*var\(--chat-input-content-pad-x\)/u)
  assert.match(cardRule, /max-width:\s*26rem/u)
  assert.match(cardRule, /border-radius:\s*var\(--ui-radius-overlay\)/u)
  assert.match(titleRule, /overflow-wrap:\s*anywhere/u)
})
