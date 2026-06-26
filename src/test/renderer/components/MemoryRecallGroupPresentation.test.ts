/**
 * @test-meta
 * title: 召回记忆展示结构
 * summary: 渲染层 · 聊天：验证召回记忆在 transcript 流内展示，并复用轻折叠与统一建议卡片。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

function readRule(styles: string, selector: string): string {
  const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  const match = styles.match(new RegExp(`${escapedSelector}\\s*\\{(?<body>[^}]*)\\}`, 'u'))

  assert.ok(match?.groups?.body, `expected ${selector} rule to exist`)

  return match.groups.body
}

test('memory recall group uses the same disclosure row as processed activity', () => {
  const source = readRendererFile('components/chat/conversation/cards/MemoryRecallGroup.tsx')
  const styles = readRendererFile(
    'styles/components/chat/conversation/cards/MemoryRecallGroup.module.css'
  )

  assert.match(source, /ToolActivityDisclosure/u)
  assert.match(source, /InteractionSuggestionCard/u)
  assert.match(source, /label=\{t\('chat\.recalledMemoryGroupLabel'/u)
  assert.doesNotMatch(source, /CollapsibleBlockFrame/u)
  assert.doesNotMatch(source, /<Disclosure/u)
  assert.doesNotMatch(source, /<article/u)
  assert.doesNotMatch(styles, /\.group:global\(\.velar-collapsible-block-frame\)/u)
  assert.match(styles, /\.group/u)
  assert.match(styles, /\.memoryCard:global\(\.velar-action-card\)/u)
})

test('memory recall group keeps compact card content without helper copy', () => {
  const source = readRendererFile('components/chat/conversation/cards/MemoryRecallGroup.tsx')
  const styles = readRendererFile(
    'styles/components/chat/conversation/cards/MemoryRecallGroup.module.css'
  )
  const memoryIconRule = readRule(styles, '.memoryIcon:global(.velar-action-card-icon)')
  const memoryDescriptionRule = readRule(
    styles,
    '.memoryCard :global(.velar-action-card-description)'
  )
  const memoryMetaRule = readRule(styles, '.memoryMeta')

  assert.doesNotMatch(source, /recalledMemoryGroupDescription/u)
  assert.doesNotMatch(styles, /\.description/u)
  assert.doesNotMatch(source, /<span className=\{styles\.memoryBadge\}>\{memory\.kind\}<\/span>/u)
  assert.doesNotMatch(source, /renderMemoryTagNodes/u)
  assert.doesNotMatch(source, /memory\.tags/u)
  assert.match(source, /className=\{styles\.memoryAside\}/u)
  assert.match(source, /className=\{styles\.memoryDate\}/u)
  assert.match(memoryIconRule, /align-self:\s*center/u)
  assert.match(memoryDescriptionRule, /overflow:\s*hidden/u)
  assert.match(memoryDescriptionRule, /text-overflow:\s*ellipsis/u)
  assert.match(memoryDescriptionRule, /white-space:\s*nowrap/u)
  assert.doesNotMatch(memoryDescriptionRule, /-webkit-line-clamp/u)
  assert.match(memoryMetaRule, /text-\[11px\]/u)
  assert.match(memoryMetaRule, /foreground-tertiary/u)
  assert.match(readRule(styles, '.memoryDate'), /foreground-tertiary/u)
})

test('memory recall cards open a right-side detail tab without repeating the source in the title', () => {
  const source = readRendererFile('components/chat/conversation/cards/MemoryRecallGroup.tsx')
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const surface = readRendererFile('features/chat/surfaces/ChatConversationSurface.tsx')
  const sessionPane = readRendererFile('features/chat/surfaces/ChatSessionPaneSurface.tsx')
  const page = readRendererFile('pages/ChatPage.tsx')
  const stageChrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const workbenchStage = readRendererFile('features/chat/surfaces/ChatWorkspaceWorkbenchStage.tsx')
  const systemStage = readRendererFile('features/chat/surfaces/ChatSystemWorkspaceStage.tsx')
  const editorPanel = readRendererFile('features/workbench/components/editor/EditorPanel.tsx')
  const editorTabBar = readRendererFile('features/workbench/components/editor/EditorTabBar.tsx')
  const detailPanel = readRendererFile('features/chat/surfaces/ChatMemoryRecallDetailPanel.tsx')

  assert.match(source, /onOpenMemory\?: \(memory: RecalledMemoryTrace\) => void/u)
  assert.match(source, /formatRecalledMemoryCardTitle\(memory\.title, sourceRoleLabel\)/u)
  assert.match(source, /role="button"/u)
  assert.match(source, /tabIndex=\{0\}/u)
  assert.match(source, /onOpenMemory\?\.\(memory\)/u)

  assert.match(pane, /onOpenRecalledMemory\?: \(memory: RecalledMemoryTrace\) => void/u)
  assert.match(pane, /onOpenMemory=\{onOpenRecalledMemory\}/u)
  assert.match(
    surface,
    /onOpenRecalledMemory\?: ChatConversationPaneProps\['onOpenRecalledMemory'\]/u
  )
  assert.match(
    sessionPane,
    /onOpenRecalledMemory\?: ChatConversationPaneProps\['onOpenRecalledMemory'\]/u
  )
  assert.match(page, /selectedRecalledMemory/u)
  assert.match(page, /onOpenRecalledMemory=\{openRecalledMemoryInStage\}/u)
  assert.doesNotMatch(page, /openWorkerThreadInStage[\s\S]*setSelectedRecalledMemory\(null\)/u)
  assert.doesNotMatch(page, /openRecalledMemoryInStage[\s\S]*setSelectedWorkerThreadId\(null\)/u)
  assert.match(stageChrome, /selectedRecalledMemory\?: LooseOptional<RecalledMemoryTrace>/u)
  assert.match(stageChrome, /activeWorkspaceStageAuxiliaryTabId/u)
  assert.match(stageChrome, /LazyChatMemoryRecallDetailPanel/u)
  assert.match(stageChrome, /buildChatWorkspaceStageAuxiliaryTabs/u)
  assert.match(stageChrome, /workspaceStageAuxiliaryTabs/u)
  assert.match(
    stageChrome,
    /const \[openedWorkspaceStageMemories,\s*setOpenedWorkspaceStageMemories\]\s*=\s*useState<\s*RecalledMemoryTrace\[\]\s*>/u
  )
  assert.match(
    stageChrome,
    /function openWorkspaceStageMemory\(\s*memory: RecalledMemoryTrace\s*\): void/u
  )
  assert.match(stageChrome, /openedRecalledMemories\.map/u)
  assert.match(stageChrome, /kind: 'memory'/u)
  assert.match(stageChrome, /active: activeAuxiliaryTabId === memoryTabId/u)
  assert.match(stageChrome, /onActiveAuxiliaryTabIdChange\(memoryTabId\)/u)
  assert.match(stageChrome, /deactivateWorkspaceStageAuxiliaryTab/u)
  assert.match(stageChrome, /onClose: \(\) => onCloseRecalledMemory\(memory\)/u)
  assert.doesNotMatch(stageChrome, /if \(!selectedRecalledMemory\) return workerThreadTabs/u)
  assert.doesNotMatch(stageChrome, /const clearWorkspaceStageAuxiliaryTabs/u)
  assert.doesNotMatch(stageChrome, /LazyChatMemoryRecallDetailStage/u)
  assert.doesNotMatch(stageChrome, /isMemoryDetailPaneActive/u)
  assert.doesNotMatch(stageChrome, /memoryRecallStage/u)
  assert.match(workbenchStage, /auxiliaryTabs\?: WorkbenchEditorPanelAuxiliaryTab\[\]/u)
  assert.match(workbenchStage, /auxiliaryTabs,/u)
  assert.match(systemStage, /auxiliaryTabs\?: WorkbenchEditorPanelAuxiliaryTab\[\]/u)
  assert.match(systemStage, /auxiliaryTabs/u)
  assert.match(editorPanel, /export interface WorkbenchEditorPanelAuxiliaryTab/u)
  assert.match(editorPanel, /auxiliaryTabs/u)
  assert.match(editorPanel, /activeAuxiliaryTab/u)
  assert.match(editorPanel, /activeAuxiliaryTab\.content/u)
  assert.match(editorTabBar, /auxiliaryTabItems/u)
  assert.match(editorTabBar, /data-kind=\{tab\.kind \?\? 'auxiliary'\}/u)
  assert.doesNotMatch(detailPanel, /editorTabBar/u)
  assert.doesNotMatch(detailPanel, /editorTabClose/u)
  assert.doesNotMatch(detailPanel, /onClose/u)
  assert.match(detailPanel, /formatRecalledMemoryCardTitle\(memory\.title, sourceRoleLabel\)/u)
})

test('chat conversation renders recalled memories through the transcript flow', () => {
  const pane = readRendererFile('components/chat/conversation/layout/ChatConversationPane.tsx')
  const transcript = readRendererFile('components/chat/conversation/layout/ChatTranscript.tsx')
  const bubble = readRendererFile('components/chat/conversation/bubbles/MessageBubble.tsx')
  const assistantBubble = readRendererFile(
    'components/chat/conversation/bubbles/AssistantMessageBubble.tsx'
  )
  const assistantSegments = readRendererFile(
    'components/chat/conversation/bubbles/AssistantMessageSegments.tsx'
  )

  assert.match(pane, /renderActivityLeadingElement=\{renderRecalledMemoriesActivityElement\}/u)
  assert.doesNotMatch(pane, /renderBeforeMessage=\{renderRecalledMemoriesBeforeMessage\}/u)
  assert.doesNotMatch(pane, /latestRecalledMemories/u)
  assert.doesNotMatch(pane, /<MemoryRecallGroup memories=\{latestRecalledMemories\}/u)
  assert.match(transcript, /renderActivityLeadingElement\?:/u)
  assert.match(
    transcript,
    /activityLeadingElement=\{renderActivityLeadingElement\?\.\(message\)\}/u
  )
  assert.match(bubble, /activityLeadingElement\?: LooseOptional<ReactElement>/u)
  assert.match(assistantBubble, /activityLeadingElement = null/u)
  assert.match(assistantBubble, /activityLeadingElement=\{activityLeadingElement\}/u)
  assert.match(assistantSegments, /activityLeadingElement = null/u)
  assert.match(assistantSegments, /activityLeadingElementRendered/u)
  assert.match(assistantSegments, /segments\.push\(activityLeadingElement\)/u)
})
