/**
 * @test-meta
 * title: 聊天输入框激活芯片样式
 * summary: 渲染层 · 聊天输入框：背景仍走 CSS token，文字走 tinted surface 前景变量。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatInputStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/composer/ChatInput.module.css'
)
const ComposerSlashSkillMenuStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/composer/ComposerSlashSkillMenu.module.css'
)

function readChatInputStyles(): string {
  return readFileSync(ChatInputStylesPath, 'utf8')
}

function readComposerSlashSkillMenuStyles(): string {
  return readFileSync(ComposerSlashSkillMenuStylesPath, 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('execution mode composer chips render as inline toolbar chips with hover remove affordance', () => {
  const styles = readChatInputStyles()
  const activeChipRule = readRule(styles, '.executionModeChip')
  const activeChipHoverRule = readRule(styles, '.executionModeChip:hover')
  const leadingButtonRule = readRule(styles, '.activePluginLeadingRemoveButton')
  const defaultIconHoverRule = readRule(styles, '.executionModeChip:hover .activePluginIconDefault')
  const removeIconHoverRule = readRule(styles, '.executionModeChip:hover .activePluginIconRemove')

  assert.match(activeChipRule, /background:\s*transparent/u)
  assert.match(activeChipRule, /color:\s*var\(--foreground-secondary\)/u)
  assert.doesNotMatch(activeChipRule, /--tinted-surface-bg/u)
  assert.match(activeChipHoverRule, /background:\s*var\(--background-muted\)/u)
  assert.match(leadingButtonRule, /width:\s*16px/u)
  assert.match(leadingButtonRule, /height:\s*16px/u)
  assert.match(leadingButtonRule, /line-height:\s*0/u)
  assert.match(leadingButtonRule, /background:\s*transparent/u)
  assert.match(defaultIconHoverRule, /opacity:\s*0/u)
  assert.match(removeIconHoverRule, /opacity:\s*1/u)
})

test('legacy active plugin chips keep tinted surfaces instead of execution-chip styling', () => {
  const styles = readChatInputStyles()
  const activeChipRule = readRule(styles, '.activePluginChip')
  const activeChipHoverRule = readRule(styles, '.activePluginChip:hover')

  assert.match(activeChipRule, /background:\s*var\(--composer-plugin-bg/u)
  assert.match(activeChipRule, /color:\s*var\(--tinted-surface-fg/u)
  assert.doesNotMatch(activeChipRule, /background:\s*transparent/u)
  assert.doesNotMatch(activeChipHoverRule, /background:\s*var\(--background-muted\)/u)
  assert.doesNotMatch(styles, /\.activePluginChip:hover \.activePluginIconDefault/u)
  assert.doesNotMatch(styles, /\.activePluginChip:hover \.activePluginIconRemove/u)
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

test('composer primary menu active toggles do not render selected backgrounds', () => {
  const styles = readChatInputStyles()
  const activeItemRule = readRule(styles, `.composerMenuItem[data-active='true']`)
  const activeItemHoverRule = readRule(styles, `.composerMenuItem[data-active='true']:hover`)
  const switchCheckedRule = readRule(styles, `.composerMenuSwitch[data-slot='switch'][data-state='checked'] > span`)

  assert.match(activeItemRule, /background:\s*transparent/u)
  assert.doesNotMatch(activeItemRule, /background:\s*var\(--background-muted\)/u)
  assert.match(activeItemHoverRule, /background:\s*var\(--background-muted\)/u)
  assert.match(switchCheckedRule, /transform:\s*translateX\(12px\)/u)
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

test('active skill chips and composer file chips keep an integrated input surface', () => {
  const styles = readChatInputStyles()
  const activeSkillRule = readRule(styles, '.activeSkillChip')
  const filePreviewRule = readRule(styles, '.filePreview')
  const fileChipRule = readRule(styles, '.fileChip')
  const fileChipHoverRule = readRule(styles, '.fileChip:hover')
  const fileChipFocusRule = readRule(styles, '.fileChip:focus-visible')
  const fileChipIconRule = readRule(styles, '.fileChipIcon')
  const fileChipRemoveHoverRule = readRule(styles, '.fileChipRemove:hover')

  assert.match(
    activeSkillRule,
    /--status-teal-soft/u,
    'active skill chips should keep teal soft bg'
  )
  assert.doesNotMatch(filePreviewRule, /border-b/u)
  assert.match(filePreviewRule, /padding-inline:\s*var\(--chat-input-content-pad-x\)/u)
  assert.match(
    fileChipRule,
    /background:\s*transparent/u,
    'file chips should merge into the composer surface instead of rendering a gray card'
  )
  assert.match(
    fileChipRule,
    /border:\s*1px solid var\(--border\)/u,
    'file chips should keep a visible border while merging into the composer surface'
  )
  assert.match(
    fileChipHoverRule,
    /background:\s*var\(--background-muted\)/u,
    'file chips should show a light neutral hover surface'
  )
  assert.match(
    fileChipFocusRule,
    /background:\s*var\(--background-muted\)/u,
    'keyboard focus should use the same neutral surface as hover'
  )
  assert.match(
    fileChipRemoveHoverRule,
    /background:\s*var\(--background-muted\)/u,
    'remove hover should use a neutral gray hover surface'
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

test('composer slash skill menu references the renderer entry stylesheet with a resolvable path', () => {
  const styles = readComposerSlashSkillMenuStyles()
  const referenceMatch = styles.match(/@reference\s+"(?<path>[^"]+)"/u)

  assert.ok(referenceMatch?.groups?.path, 'expected composer slash skill menu to declare a Tailwind reference')
  assert.equal(referenceMatch.groups.path, '../../../../index.css')
  assert.equal(
    existsSync(resolve(dirname(ComposerSlashSkillMenuStylesPath), referenceMatch.groups.path)),
    true,
    'expected composer slash skill menu Tailwind reference path to resolve'
  )
})
