/**
 * @test-meta
 * title: 纯净聊天外部切换按钮
 * summary: 验证纯净聊天从「+」菜单移出，改为工具栏独立图标
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerToolbarLeadingPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ComposerToolbarLeading.tsx'
)
const ChatInputPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ChatInput.tsx'
)
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)

test('pure chat slot is removed from composer primary panel order', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('pure-chat' as never), false)
})

test('composer toolbar renders external pure chat toggle after add menu', () => {
  const source = readFileSync(ComposerToolbarLeadingPath, 'utf8')

  assert.match(source, /ComposerPureChatToggle/u)
  assert.match(source, /pureChatToggle/u)
})

test('chat input disables add menu while pure chat is active', () => {
  const source = readFileSync(ChatInputPath, 'utf8')

  assert.match(source, /composerAddMenuDisabled = composerDisabled \|\| pureChatMode/u)
  assert.match(source, /composerPureChatModeHint/u)
})

test('composer add menu primary panel no longer exposes pure chat switch', () => {
  const source = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.doesNotMatch(source, /case 'pure-chat':/u)
  assert.doesNotMatch(source, /showPureChatControl/u)
})
