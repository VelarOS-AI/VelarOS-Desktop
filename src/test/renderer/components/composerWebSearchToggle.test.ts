/**
 * @test-meta
 * title: Composer 联网搜索切换
 * summary: 验证「+」菜单主面板暴露联网搜索开关，并接入会话/草稿状态
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { MessageKey } from '../../../renderer/src/i18n'
import { readMessage } from '../../../renderer/src/i18n/core/i18n.shared'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const ComposerActiveChipsBarPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ComposerActiveChipsBar.tsx'
)
const ChatInputPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ChatInput.tsx'
)
const ChatInputStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/composer/ChatInput.module.css'
)
const BuildChatPageComposerControlPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts'
)

test('web-search slot is registered in composer primary panel order', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('web-search' as never), true)
})

test('primary panel exposes web search switch with localized label', () => {
  const source = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.match(source, /case 'web-search':/u)
  assert.match(source, /data-plugin-id="web-search"/u)
  assert.match(source, /label=\{t\('chat\.composerWebSearch'\)\}/u)
  assert.match(source, /help=\{t\('chat\.composerWebSearchHint'\)\}/u)
  assert.match(source, /updateWebSearchEnabled/u)
})

test('active chips bar shows web search chip only when enabled', () => {
  const source = readFileSync(ComposerActiveChipsBarPath, 'utf8')

  assert.match(source, /case 'web-search':/u)
  assert.match(source, /showWebSearchChip/u)
  assert.match(source, /canToggleWebSearch && !pureChatMode && webSearchEnabled/u)
  assert.match(source, /label=\{t\('chat\.composerWebSearch'\)\}/u)
  assert.match(source, /removeAriaLabel=\{t\('chat\.composerWebSearch'\)\}/u)
  assert.match(source, /chipDataPluginId="web-search"/u)
  assert.match(source, /onClearWebSearch/u)
  assert.doesNotMatch(source, /showWebSearchDisabledChip/u)
  assert.doesNotMatch(source, /composerWebSearchDisabledShort/u)
})

test('chat input passes pure chat mode into active chips bar', () => {
  const source = readFileSync(ChatInputPath, 'utf8')

  assert.match(source, /pureChatMode=\{pureChatMode\}/u)
})

test('composer control wires web search capability toggle', () => {
  const source = readFileSync(BuildChatPageComposerControlPath, 'utf8')

  assert.match(source, /webSearch: boolean/u)
  assert.match(source, /webSearchEnabled: draft\.webSearchEnabled/u)
  assert.match(source, /onWebSearchEnabledChange: optionalWhen\(\s*capabilities\.webSearch/u)
})

test('web search copy resolves in supported locales', () => {
  const keys = [
    'chat.composerWebSearch',
    'chat.composerWebSearchHint',
    'chat.composerWebSearchDisabledShort',
  ] as const satisfies MessageKey[]

  for (const locale of ['zh-CN', 'en-US'] as const) {
    for (const key of keys) {
      const message = readMessage(locale, key)
      assert.notEqual(message, key)
      assert.notEqual(message.trim(), '')
    }
  }
})

test('session web search defaults to off', async () => {
  const { DefaultSessionWebSearchEnabled } = await import(
    '../../../../packages/core/src/constants/config'
  )

  assert.equal(DefaultSessionWebSearchEnabled, false)
})

test('web search chip uses blue composer accent token', () => {
  const styles = readFileSync(ChatInputStylesPath, 'utf8')

  assert.match(
    styles,
    /\.activePluginChip\[data-plugin-id='web-search'\][\s\S]*--composer-plugin-bg:\s*var\(--chat-input-accent-blue-soft\)/u
  )
  assert.doesNotMatch(styles, /data-plugin-id='web-search'[\s\S]*status-slate-soft/u)
})
