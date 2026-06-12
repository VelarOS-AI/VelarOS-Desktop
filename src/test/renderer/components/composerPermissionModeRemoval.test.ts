/**
 * @test-meta
 * title: Composer permission mode removal
 * summary: 渲染层 · 聊天输入框：验证旧会话权限模式不再出现在输入框控制面。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ComposerAddMenuPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/ComposerAddMenu.tsx'
)
const ComposerAddMenuPrimaryPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx'
)
const ComposerAddMenuSubmenuSectionsPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/composer/addMenu/ComposerAddMenuSubmenuSections.tsx'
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
const RuntimePermissionSetterSurfacePaths = [
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatSessionActions.ts',
  '../../../renderer/src/hooks/chat/runtime/hooks/useChat/chatContext.tsx',
  '../../../renderer/src/features/chat/hooks/useChatPageSurface/useChatPageSessionVmSlice.ts',
  '../../../renderer/src/features/agentSurface/hooks/useAgentSurfaceRuntimeContext.ts',
  '../../../renderer/src/features/agentSurface/hooks/useAgentSurfaceSession.ts',
  '../../../renderer/src/features/devWorkbench/hooks/useDevWorkbenchPageModel.tsx',
].map((relativePath) => resolve(TestDir, relativePath))

test('composer primary panel order no longer contains permission mode slot', async () => {
  const { COMPOSER_PRIMARY_PANEL_SLOT_ORDER } = await import(
    '../../../renderer/src/components/chat/composer/composerPrimaryPanelOrder'
  )

  assert.equal(COMPOSER_PRIMARY_PANEL_SLOT_ORDER.includes('permissions' as never), false)
})

test('composer add menu no longer mounts permission mode UI', () => {
  const addMenuSource = readFileSync(ComposerAddMenuPath, 'utf8')
  const primaryPanelSource = readFileSync(ComposerAddMenuPrimaryPanelPath, 'utf8')
  const submenuSource = readFileSync(ComposerAddMenuSubmenuSectionsPath, 'utf8')

  assert.doesNotMatch(addMenuSource, /FullAccess/u)
  assert.doesNotMatch(addMenuSource, /permissionOptions|handlePermissionSelect/u)
  assert.doesNotMatch(primaryPanelSource, /case 'permissions'|showPermissionControl/u)
  assert.doesNotMatch(submenuSource, /composerPermissions|permissionApprovalMode|full-access/u)
})

test('chat input and page composer control do not expose permission mode callbacks', () => {
  const chatInputSource = readFileSync(ChatInputPath, 'utf8')
  const composerControlSource = readFileSync(BuildChatPageComposerControlPath, 'utf8')

  assert.doesNotMatch(chatInputSource, /permissionApprovalMode|onPermissionApprovalModeChange/u)
  assert.doesNotMatch(composerControlSource, /permissions|onPermissionApprovalModeChange/u)
})

test('renderer send payload no longer includes legacy permission mode', () => {
  const sendMessageSource = readFileSync(UseChatExecutionSendMessagePath, 'utf8')

  assert.doesNotMatch(sendMessageSource, /permissionApprovalMode/u)
})

test('renderer runtime surfaces no longer expose permission mode setter', () => {
  for (const path of RuntimePermissionSetterSurfacePaths) {
    assert.doesNotMatch(readFileSync(path, 'utf8'), /setSessionPermissionApprovalMode/u)
  }
})
