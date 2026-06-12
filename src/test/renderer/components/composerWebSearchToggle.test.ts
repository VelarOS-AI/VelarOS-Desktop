/**
 * @test-meta
 * title: Composer 联网搜索开关删除
 * summary: 验证联网搜索不再作为会话/Composer 可调参数暴露。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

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
const BuildChatPageComposerControlPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts'
)
const UseChatExecutionSendMessagePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const ZhMessagesPath = resolve(TestDir, '../../../renderer/src/i18n/messages/zh-CN.ts')
const EnMessagesPath = resolve(TestDir, '../../../renderer/src/i18n/messages/en-US.ts')

test('web-search slot is removed from composer primary panel order', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('web-search' as never), false)
})

test('primary panel no longer exposes web search switch', () => {
  const source = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.doesNotMatch(source, /case 'web-search'|data-plugin-id="web-search"/u)
  assert.doesNotMatch(source, /composerWebSearch|updateWebSearchEnabled/u)
})

test('active chips bar no longer shows web search chip', () => {
  const source = readFileSync(ComposerActiveChipsBarPath, 'utf8')

  assert.doesNotMatch(source, /case 'web-search'|showWebSearchChip|chipDataPluginId="web-search"/u)
  assert.doesNotMatch(source, /canToggleWebSearch|webSearchEnabled|composerWebSearch/u)
})

test('chat input and composer control do not expose web search callbacks', () => {
  const chatInputSource = readFileSync(ChatInputPath, 'utf8')
  const composerControlSource = readFileSync(BuildChatPageComposerControlPath, 'utf8')

  assert.doesNotMatch(chatInputSource, /webSearchEnabled|onWebSearchEnabledChange|canToggleWebSearch/u)
  assert.doesNotMatch(composerControlSource, /webSearch|webSearchEnabled|onWebSearchEnabledChange/u)
})

test('web search composer copy is removed from supported locales', () => {
  const zhSource = readFileSync(ZhMessagesPath, 'utf8')
  const enSource = readFileSync(EnMessagesPath, 'utf8')

  assert.doesNotMatch(zhSource, /composerWebSearch/u)
  assert.doesNotMatch(enSource, /composerWebSearch/u)
})

test('renderer send payload no longer includes web search session flag', () => {
  const sendMessageSource = readFileSync(UseChatExecutionSendMessagePath, 'utf8')

  assert.doesNotMatch(sendMessageSource, /webSearchEnabled/u)
})
