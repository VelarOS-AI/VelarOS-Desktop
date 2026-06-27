/**
 * @test-meta
 * title: 纯净聊天控制删除
 * summary: 渲染层 · 聊天输入框：验证 pureChatMode 不再作为 Composer 控制外露。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatInputPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ChatInput.tsx'
)
const ChatComposerControlPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts'
)
const ComposerSurfaceParamsPath = resolve(
  TestDir,
  '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/composerSurfaceParams.ts'
)
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const ComposerToolbarLeadingPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ComposerToolbarLeading.tsx'
)
const UseChatExecutionSendMessagePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const CoreChatTypesPath = resolve(TestDir, '../../../../packages/core/src/types/index.ts')

test('pure chat slot is removed from composer primary panel order', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('pure-chat' as never), false)
})

test('composer toolbar no longer renders an external pure chat toggle', () => {
  const sources = [
    ComposerToolbarLeadingPath,
    ChatInputPath,
    ChatComposerControlPath,
    ComposerSurfaceParamsPath,
  ]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')

  assert.doesNotMatch(sources, /ComposerPureChatToggle/u)
  assert.doesNotMatch(sources, /pureChatToggle/u)
  assert.doesNotMatch(sources, /onPureChatModeChange/u)
})

test('chat input no longer disables add menu through pure chat state', () => {
  const source = readFileSync(ChatInputPath, 'utf8')

  assert.doesNotMatch(source, /composerAddMenuDisabled = composerDisabled \|\| pureChatMode/u)
  assert.doesNotMatch(source, /composerPureChatModeHint/u)
})

test('composer add menu primary panel no longer exposes pure chat switch', () => {
  const source = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')

  assert.doesNotMatch(source, /case 'pure-chat':/u)
  assert.doesNotMatch(source, /showPureChatControl/u)
})

test('send request shape carries explicit pureChatMode (decoupled from space)', () => {
  const sendMessageSource = readFileSync(UseChatExecutionSendMessagePath, 'utf8')
  const coreTypesSource = readFileSync(CoreChatTypesPath, 'utf8')
  const chatSendRequestBody = coreTypesSource.match(
    /export interface ChatSendRequest \{(?<body>[\s\S]*?)\n\}/u
  )?.groups?.body

  assert.ok(chatSendRequestBody)
  // 纯聊天与 space 解耦：请求显式携带 pureChatMode，不再由 space===System 推断。
  assert.match(sendMessageSource, /\bpureChatMode\b/u)
  assert.match(chatSendRequestBody, /pureChatMode\?: boolean/u)
})
