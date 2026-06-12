/**
 * @test-meta
 * title: Workbench 嵌入内核
 * summary: 渲染层 · Workbench：验证嵌入内核只承载文件树、编辑器和变更视图，不夹带独立 IDE 外壳。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

test('WorkbenchEmbeddedKernel owns only the embeddable file editor and change panels', () => {
  const kernel = readRendererFile('features/workbench/components/embedded/WorkbenchEmbeddedKernel.tsx')
  const standalone = readRendererFile('features/workbench/StandaloneWorkbenchPagePresentation.tsx')
  const adapter = readRendererFile('features/workbench/components/embedded/workbenchEmbeddedKernelAdapter.ts')

  assert.match(kernel, /FilePanel/u)
  assert.match(kernel, /EditorPanel/u)
  assert.match(kernel, /CommitPanel/u)
  assert.match(kernel, /WorkbenchEmbeddedSessionChangesPanel/u)
  assert.match(kernel, /changes\.kind === 'session'/u)
  assert.doesNotMatch(kernel, /CommandPanel/u)
  assert.doesNotMatch(kernel, /WorkbenchCommandPanel/u)
  assert.doesNotMatch(kernel, /WorkbenchChatPanel/u)
  assert.doesNotMatch(kernel, /RightToolStrip/u)
  assert.doesNotMatch(kernel, /StandaloneWorkbenchPageModel/u)
  assert.match(kernel, /WorkbenchEmbeddedKernelModel/u)
  assert.match(adapter, /StandaloneWorkbenchPageModel/u)
  assert.match(adapter, /buildStandaloneWorkbenchEmbeddedKernelModel/u)
  assert.match(standalone, /WorkbenchEmbeddedKernel/u)
  assert.match(standalone, /buildStandaloneWorkbenchEmbeddedKernelModel/u)
  assert.match(standalone, /leftMode=\{surface\.activeLeftTool === 'project' \? 'files' : 'changes'\}/u)
})

test('chat workspace stage lazy-loads the embedded workbench companion', () => {
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const stage = readRendererFile('features/chat/surfaces/ChatWorkspaceWorkbenchStage.tsx')

  assert.match(chrome, /LazyChatWorkspaceWorkbenchStage/u)
  assert.match(chrome, /resolveChatWorkspaceStageActivePath/u)
  assert.match(chrome, /resolveChatWorkspaceStageSessionChanges/u)
  assert.match(chrome, /activeWorkspacePath=\{activeWorkspacePath\}/u)
  assert.match(chrome, /sessionChangeEntries=\{sessionChangeEntries\}/u)
  assert.match(chrome, /stagePane/u)
  assert.match(chrome, /chatRail/u)
  assert.match(stage, /activeWorkspacePath\?: LooseOptional<string>/u)
  assert.match(stage, /sessionChangeEntries: WorkbenchEmbeddedSessionChangeItem\[\]/u)
  assert.match(stage, /changes: \{\s*kind: 'session'/u)
  assert.doesNotMatch(stage, /changeItems: gitState\.changeItems/u)
  assert.match(stage, /resolveWorkbenchProjectForRootPath/u)
  assert.match(stage, /useStandaloneWorkbenchPageModel\(\{\s*lockedProjectId: project\.id,\s*surface: 'embedded'/u)
  assert.match(stage, /buildStandaloneWorkbenchEmbeddedKernelModel/u)
  assert.match(stage, /showEditorTopBar: false/u)
  assert.match(stage, /useState<WorkbenchEmbeddedKernelLeftMode>\('files'\)/u)
  assert.match(stage, /lastAutoOpenedPathRef/u)
  assert.match(stage, /void handleWorkbenchChatWorkspacePathOpen\(path\)/u)
  assert.match(stage, /stageModeRail/u)
  assert.doesNotMatch(stage, /CommandPanel/u)
  assert.doesNotMatch(stage, /StandaloneWorkbenchPagePresentation/u)
})

test('chat workspace stage routes conversation file actions into the embedded workbench', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const stage = readRendererFile('features/chat/surfaces/ChatWorkspaceWorkbenchStage.tsx')

  assert.match(chrome, /ChatWorkspaceStageFileActions/u)
  assert.match(chrome, /onFileActionsChange=\{setStageFileActions\}/u)
  assert.match(chrome, /typeof children === 'function' \? children\(stageFileActions\) : children/u)
  assert.match(stage, /onFileActionsChange/u)
  assert.match(stage, /handleWorkbenchChatFileChangeOpen/u)
  assert.match(stage, /handleWorkbenchChatFileChangesReview/u)
  assert.match(stage, /handleWorkbenchChatWorkspacePathOpen/u)
  assert.match(chatPage, /workspaceStageActions/u)
  assert.match(chatPage, /onOpenFileChange=\{workspaceStageActions\.onOpenFileChange\}/u)
  assert.match(chatPage, /onReviewFileChanges=\{workspaceStageActions\.onReviewFileChanges\}/u)
  assert.match(chatPage, /onOpenWorkspacePath=\{workspaceStageActions\.onOpenWorkspacePath\}/u)
})

test('ordinary workspace file links prefer the workspace stage opener before light editor', () => {
  const actions = readRendererFile('features/chat/surfaces/chatWorkspaceStageFileActions.ts')
  const pane = readRendererFile('features/chat/surfaces/ChatSessionPaneSurface.tsx')
  const surface = readRendererFile('features/chat/surfaces/ChatConversationSurface.tsx')
  const transcript = readRendererFile('components/chat/conversation/layout/ChatTranscript.tsx')
  const bubble = readRendererFile('components/chat/conversation/bubbles/MessageBubble.tsx')
  const assistant = readRendererFile('components/chat/conversation/bubbles/AssistantMessageBubble.tsx')
  const viewModel = readRendererFile('hooks/chat/messages/useChatMessageActionViewModel.ts')

  assert.match(actions, /onOpenWorkspacePath\?: \(path: string\)/u)
  assert.match(pane, /onOpenWorkspacePath/u)
  assert.match(surface, /onOpenWorkspacePath/u)
  assert.match(transcript, /onOpenWorkspacePath/u)
  assert.match(bubble, /onOpenWorkspacePath/u)
  assert.match(assistant, /onOpenWorkspacePath/u)
  assert.match(viewModel, /onOpenWorkspacePath\?: \(path: string\)/u)
  assert.match(viewModel, /await onOpenWorkspacePath\(resolvedPath\)/u)
  assert.match(viewModel, /rendererIpc\.workspace\.openPath\(sessionId, resolvedPath/u)
})
