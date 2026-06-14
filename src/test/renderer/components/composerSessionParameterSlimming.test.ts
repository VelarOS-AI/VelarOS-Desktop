/**
 * @test-meta
 * title: Composer session parameter slimming
 * summary: 渲染层 · 聊天输入框：验证旧会话级 autoMemory/workspaceSandbox 控制不再外露。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const paths = {
  primaryOrder: resolve(
    TestDir,
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder.ts'
  ),
  chatInput: resolve(TestDir, '../../../renderer/src/components/chat/composer/ChatInput.tsx'),
  addMenuTypes: resolve(
    TestDir,
    '../../../renderer/src/components/chat/composer/addMenu/composerAddMenu.types.ts'
  ),
  addMenuBridge: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/composer/buildChatInputComposerAddMenuProps.ts'
  ),
  composerControl: resolve(
    TestDir,
    '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/buildChatPageComposerControl.ts'
  ),
  composerParams: resolve(
    TestDir,
    '../../../renderer/src/features/chat/hooks/useChatPageComposerSurface/composerSurfaceParams.ts'
  ),
  draftState: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/composer/useChatComposerDraftState.ts'
  ),
  queuedDrafts: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/composer/useQueuedComposerDrafts.ts'
  ),
  submission: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/composer/useChatComposerSubmission.ts'
  ),
  runtimeActions: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/runtime/hooks/useChatSessionActions.ts'
  ),
  chatContext: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatContext.tsx'
  ),
  sendMessage: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
  ),
  chatTypes: resolve(TestDir, '../../../renderer/src/hooks/chat/runtime/models/chatTypes.ts'),
  factories: resolve(
    TestDir,
    '../../../renderer/src/hooks/chat/state/session/chatSessionFactories.ts'
  ),
}

test('composer primary panel no longer contains hidden session-parameter slots', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('run-profile' as never), false)
  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('auto-memory' as never), false)
})

test('chat input and add-menu bridge do not expose deleted session parameter controls', () => {
  const combinedSource = [
    paths.chatInput,
    paths.addMenuTypes,
    paths.addMenuBridge,
    paths.composerControl,
    paths.composerParams,
  ]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')

  assert.doesNotMatch(
    combinedSource,
    /autoMemoryEnabled|onAutoMemoryEnabledChange|workspaceSandboxEnabled|onWorkspaceSandboxEnabledChange|browserControlMode|onBrowserControlModeChange/u
  )
})

test('composer draft, queue, and submission payloads do not carry deleted non-run-profile parameters', () => {
  const combinedSource = [paths.draftState, paths.queuedDrafts, paths.submission]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')

  assert.doesNotMatch(combinedSource, /workspaceSandboxEnabled|browserControlMode/u)
  assert.match(combinedSource, /runProfile/u)
})

test('renderer runtime no longer stores setters for deleted session parameters', () => {
  const combinedSource = [paths.runtimeActions, paths.chatContext]
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')

  assert.doesNotMatch(
    combinedSource,
    /setSessionAutoMemoryEnabled|setSessionWorkspaceSandboxEnabled|setSessionRunProfile/u
  )
})

test('renderer send request no longer includes deleted session parameter fields', () => {
  const source = readFileSync(paths.sendMessage, 'utf8')

  assert.doesNotMatch(source, /autoMemoryEnabled|workspaceSandboxEnabled|toolSurfaceProfile|browserControlMode/u)
  assert.match(source, /runProfile/u)
})

test('renderer ChatSession no longer persists deleted session parameter fields', () => {
  const chatTypesSource = readFileSync(paths.chatTypes, 'utf8')
  const factorySource = readFileSync(paths.factories, 'utf8')
  const chatSessionSource = chatTypesSource.match(
    /export interface ChatSession \{(?<body>[\s\S]*?)\n\}/u
  )?.groups?.body

  assert.ok(chatSessionSource)
  assert.doesNotMatch(
    chatSessionSource,
    /autoMemoryEnabled: boolean|workspaceSandboxEnabled: boolean|runProfile: RunProfileSelectionId|runProfile\?: RunProfileSelectionId/u
  )
  assert.doesNotMatch(
    factorySource,
    /autoMemoryEnabled|workspaceSandboxEnabled|runProfile: RunProfileSelectionId/u
  )
})
