/**
 * @test-meta
 * title: Worker thread panel structure
 * summary: 渲染层 · 组件：子 Agent 面板在页面保留摘要卡片，点击后在右侧详情面板复用线程对话。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

function readRendererFile(relativePath: string): string {
  return readFileSync(resolve(RendererDir, relativePath), 'utf8')
}

test('worker thread panel uses disclosure cards and renders completed detail inline', () => {
  const source = readRendererFile(
    'components/chat/conversation/worker-threads/WorkerThreadPanel.tsx'
  )
  const detailPanel = readRendererFile(
    'components/chat/conversation/worker-threads/WorkerThreadEditorPanel.tsx'
  )
  const body = readRendererFile(
    'components/chat/conversation/worker-threads/WorkerThreadThreadBody.tsx'
  )
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const styles = readRendererFile('styles/components/chat/ChatWindow.module.css')
  const stageStyles = readRendererFile('styles/features/chat/ChatWorkspaceStageChrome.module.css')

  assert.match(source, /selectedThreadId\?: LooseOptional<string>/u)
  assert.match(source, /onOpenThread\?: \(threadId: string\) => void/u)
  assert.match(source, /'workerThreadSummaryGrid'/u)
  assert.match(
    source,
    /import \{ ToolDisclosureCard \} from '@velaros\/ui\/product\/layout\/ToolDisclosureCard'/u
  )
  assert.match(source, /CheckCircleIcon/u)
  assert.match(source, /ClockIcon/u)
  assert.match(source, /SpinnerGapIcon/u)
  assert.match(source, /StopCircleIcon/u)
  assert.match(source, /XCircleIcon/u)
  assert.match(source, /import \{ WorkerThreadThreadBody \} from '\.\/WorkerThreadThreadBody'/u)
  assert.match(source, /<ToolDisclosureCard/u)
  assert.match(source, /'workerThreadSummaryCard'/u)
  assert.match(source, /getWorkerThreadSummaryText/u)
  assert.match(source, /function renderWorkerThreadStatusIcon/u)
  assert.match(source, /const isWaitingForUser =/u)
  assert.match(
    source,
    /isWorkerThreadActive\(thread\) && !isWaitingForUser && 'workerThreadStatusIconRunning'/u
  )
  assert.match(source, /statusTone="neutral"/u)
  assert.match(source, /statusIcon=\{renderWorkerThreadStatusIcon\(thread, statusLabel\)\}/u)
  assert.match(source, /className=\{styles\.workerThreadTarget\}/u)
  assert.match(source, /const threadIsActive = isWorkerThreadActive\(thread\)/u)
  assert.match(source, /const \[expandedCompletedThreadIds,\s*setExpandedCompletedThreadIds\]/u)
  assert.match(source, /const displayThreadId = thread\.activationId \|\| thread\.threadId/u)
  assert.match(
    source,
    /const threadIsOpen =\s*!threadIsActive && expandedCompletedThreadIds\.has\(displayThreadId\)/u
  )
  assert.match(source, /open=\{threadIsOpen\}/u)
  assert.match(source, /showCaret=\{!threadIsActive\}/u)
  assert.match(
    source,
    /onOpenChange=\{\s*threadIsActive\s*\?\s*undefined\s*:\s*\(open\) => handleWorkerThreadOpenChange\(thread, displayThreadId, open\)\s*\}/u
  )
  assert.match(source, /onClick=\{\s*threadIsActive\s*\?/u)
  assert.match(source, /if \(isWorkerThreadActive\(thread\)\)/u)
  assert.match(source, /onOpenThread\?\.\(thread\.threadId\)/u)
  assert.match(source, /\{threadIsOpen \? \(/u)
  assert.match(source, /<WorkerThreadThreadBody/u)
  assert.match(source, /shouldScrollThreadBody=\{false\}/u)
  assert.match(source, /showGuidanceInput=\{false\}/u)
  assert.doesNotMatch(source, /data-status=\{resolveWorkerThreadSummaryTone\(thread\)\}/u)
  assert.doesNotMatch(source, /getWorkerThreadSummaryLabel/u)
  assert.doesNotMatch(source, /workerThreadSummaryLabel/u)
  assert.doesNotMatch(source, /workerThreadSummaryFooter/u)
  assert.doesNotMatch(source, /CaretRightIcon/u)
  assert.match(source, /<span className=\{styles\.workerThreadTarget\}>\{targetText\}<\/span>/u)
  assert.match(
    source,
    /meta=\{\s*threadIsActive \? \(\s*<WorkerThreadStopButton[\s\S]*sessionId=\{sessionId\}[\s\S]*workspaceContextId=\{workspaceContextId\}[\s\S]*thread=\{thread\}[\s\S]*\/>\s*\) : undefined\s*\}/u
  )
  assert.doesNotMatch(source, /workerThreadHeaderActions/u)
  assert.doesNotMatch(source, /workerThreadRunningDot/u)
  assert.doesNotMatch(source, /workerThreadStatusCompleted/u)
  assert.doesNotMatch(source, /workerThreadStatusFailed/u)
  assert.doesNotMatch(source, /workerThreadSummaryCardButton/u)
  assert.doesNotMatch(source, /loadWorkerThreadDetail/u)
  assert.doesNotMatch(source, /workerThreadDetailOverlay/u)
  assert.doesNotMatch(source, /workerThreadDetailPanel/u)
  assert.doesNotMatch(source, /ToolActivityDisclosure/u)
  assert.doesNotMatch(source, /WorkerThreadDagView/u)

  assert.match(detailPanel, /loadWorkerThreadDetail/u)
  assert.match(detailPanel, /normalizeLoadedWorkerThread/u)
  assert.match(detailPanel, /styles\/components\/chat\/ChatWindow\.module\.css/u)
  assert.match(
    detailPanel,
    /className=\{`\$\{stageStyles\.workerThreadStageBody\} \$\{chatStyles\.workerThreadDetailBody\}`\}/u
  )
  assert.match(detailPanel, /<WorkerThreadThreadBody/u)
  assert.match(detailPanel, /shouldScrollThreadBody/u)
  assert.doesNotMatch(detailPanel, /useWorkbenchEditorTabOverflow/u)
  assert.doesNotMatch(detailPanel, /workbenchStyles\.editorTabBar/u)
  assert.doesNotMatch(detailPanel, /role="tablist"/u)
  assert.doesNotMatch(detailPanel, /threads\.map/u)
  assert.doesNotMatch(detailPanel, /function selectThreadTab\(threadId: string\): void/u)
  assert.doesNotMatch(detailPanel, /function closeThreadTab\(threadId: string\): void/u)
  assert.doesNotMatch(detailPanel, /workerThreadStageHeader/u)
  assert.doesNotMatch(detailPanel, /workerThreadStageTitle/u)
  assert.doesNotMatch(detailPanel, /workerThreadStageMeta/u)

  assert.match(chrome, /LazyWorkerThreadEditorPanel/u)
  assert.match(chrome, /selectedWorkerThreadId\?: LooseOptional<string>/u)
  assert.match(chrome, /workerThreads\?: ChatWorkerThread\[\]/u)
  assert.match(chrome, /const \[closedWorkerThreadIds,\s*setClosedWorkerThreadIds\] = useState/u)
  assert.match(
    chrome,
    /const \[openedWorkspaceStageWorkerThreadIds,\s*setOpenedWorkspaceStageWorkerThreadIds\]\s*=\s*useState<\s*ReadonlySet<string>\s*>/u
  )
  assert.match(chrome, /groupWorkerThreadsByTranscriptAnchor\(messages, workerThreads\)/u)
  assert.match(chrome, /listWorkerThreadsFromTranscriptPlacement\(stageWorkerThreadPlacement\)/u)
  assert.match(chrome, /findWorkerThreadReplacementForDispatchPlaceholder/u)
  assert.match(chrome, /const stageWorkerThreads = useMemo/u)
  assert.match(chrome, /const stageWorkerThreadPlacement = useMemo/u)
  assert.match(chrome, /const visibleWorkerThreads = useMemo/u)
  assert.match(
    chrome,
    /function openWorkspaceStageWorkerThread\(\s*threadId: string\s*\): void/u
  )
  assert.match(chrome, /const workspaceStageWorkerThreads = useMemo/u)
  assert.match(chrome, /openedWorkspaceStageWorkerThreadIds\.has\(thread\.threadId\)/u)
  assert.doesNotMatch(chrome, /selectedWorkerThread \? \[selectedWorkerThread\] : \[\]/u)
  assert.match(chrome, /stageWorkerThreads\.filter/u)
  assert.match(
    chrome,
    /stageWorkerThreads\.find\(\(thread\) => thread\.threadId === selectedWorkerThreadId\)/u
  )
  assert.match(chrome, /selectedWorkerThreadId\.startsWith\('dispatch:'\)/u)
  assert.match(
    chrome,
    /findWorkerThreadReplacementForDispatchPlaceholder\(\s*stageWorkerThreadPlacement,\s*selectedWorkerThreadId\s*\)/u
  )
  assert.match(chrome, /buildChatWorkspaceStageAuxiliaryTabs/u)
  assert.match(chrome, /workspaceStageAuxiliaryTabs/u)
  assert.match(chrome, /activeWorkspaceStageAuxiliaryTabId/u)
  assert.match(chrome, /visibleWorkerThreads\.map/u)
  assert.match(chrome, /kind: 'worker-thread'/u)
  assert.match(chrome, /active: activeAuxiliaryTabId === workerThreadTabId/u)
  assert.match(chrome, /onActiveAuxiliaryTabIdChange\(workerThreadTabId\)/u)
  assert.match(chrome, /content: \(/u)
  assert.match(chrome, /onClose: \(\) => onCloseWorkerThread\(thread\.threadId\)/u)
  assert.doesNotMatch(chrome, /const hasWorkerThreadStage = !!selectedWorkerThread/u)
  assert.doesNotMatch(chrome, /const isWorkerThreadPaneActive = !!selectedWorkerThread/u)
  assert.match(
    chrome,
    /const hasWorkspaceStageControls =\s*hasProjectStage \|\| hasSystemFileStage \|\| workspaceStageAuxiliaryTabs\.length > 0/u
  )
  assert.match(
    chrome,
    /const \[isWorkspaceStageFilePanelOpen,\s*setIsWorkspaceStageFilePanelOpen\] = useState\(false\)/u
  )
  assert.match(
    chrome,
    /const \[isWorkspaceStageOpen,\s*setIsWorkspaceStageOpen\] = useState\(false\)/u
  )
  assert.match(chrome, /setIsWorkspaceStageOpen\(true\)/u)
  assert.match(chrome, /usePointerResize/u)
  assert.match(chrome, /selectedWorkerThreadAutoOpenRef/u)
  assert.match(chrome, /openWorkspaceStageWorkerThread\(selectedWorkerThreadId\)/u)
  assert.match(chrome, /className=\{styles\.workspaceStageResizeHandle\}/u)
  assert.match(chrome, /<LazyWorkerThreadEditorPanel/u)
  assert.match(chrome, /thread=\{thread\}/u)
  assert.match(chrome, /visibleWorkerThreads: workspaceStageWorkerThreads/u)
  assert.match(chrome, /onSelectedWorkerThreadIdChange\?\.\(thread\.threadId\)/u)
  assert.match(chrome, /auxiliaryTabs=\{workspaceStageAuxiliaryTabs\}/u)
  assert.doesNotMatch(chrome, /<LazyChatWorkerThreadStage/u)
  assert.doesNotMatch(chrome, /threads=\{visibleWorkerThreads\}/u)
  assert.doesNotMatch(chrome, /onCloseThread=\{handleWorkerThreadClose\}/u)
  assert.match(
    chrome,
    /data-active=\{hasWorkspaceStage && isWorkspaceStageOpen \? 'true' : 'false'\}/u
  )
  assert.match(chrome, /disabled=\{!hasWorkspaceStage\}/u)
  assert.doesNotMatch(chrome, /document\.addEventListener\('pointermove'/u)
  assert.doesNotMatch(chrome, /!hasWorkerThreadStage && hasWorkspaceStageControls/u)
  assert.doesNotMatch(chrome, /!hasWorkerThreadStage \? \(/u)
  assert.doesNotMatch(chrome, /data-active=\{hasWorkerThreadStage/u)

  assert.match(styles, /\.workerThreadPanel\s*\{[^}]*background:\s*transparent/su)
  assert.match(styles, /\.workerThreadPanel\s*\{[^}]*border:\s*0/su)
  assert.match(styles, /\.workerThreadPanelViewport\s*\{[^}]*overflow:\s*visible/su)
  assert.doesNotMatch(styles, /\.workerThreadPanelViewport\s*\{[^}]*max-height/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard\s*\{[^}]*min-height:\s*118px/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard\s*\{[^}]*linear-gradient/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard::before/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCardRunning::before/su)
  assert.match(styles, /\.workerThreadSummaryCard\s*\{[^}]*border:\s*0/su)
  assert.doesNotMatch(
    styles,
    /\.workerThreadSummaryCard(?:\[[^\]]+\]|:hover)?\s*\{[^}]*border-color/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s*\{[^}]*background:\s*color-mix\(in srgb, var\(--foreground\) 2%, var\(--background\)\) !important/su
  )
  assert.doesNotMatch(styles, /--worker-thread-accent/su)
  assert.doesNotMatch(styles, /--worker-thread-surface/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard\[data-status='completed'\]\s*\{/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard\[data-status='failed'\]\s*\{/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard\[data-status='waiting'\]\s*\{/su)
  assert.match(
    styles,
    /\.workerThreadSummaryGrid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryGridTwo\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryGridThree\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryGridGrid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-header-layout\)\s*\{[^}]*position:\s*relative/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-title-row\)\s*\{[^}]*padding-right:\s*2\.25rem/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-meta\)\s*\{[^}]*position:\s*absolute/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-meta\)\s*\{[^}]*top:\s*50%/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-meta\)\s*\{[^}]*transform:\s*translateY\(-50%\)/su
  )
  assert.match(
    styles,
    /\.workerThreadStopButton\s*\{[^}]*width:\s*1\.75rem/su
  )
  assert.match(
    styles,
    /\.workerThreadStopButton\s*\{[^}]*height:\s*1\.75rem/su
  )
  assert.match(
    styles,
    /\.workerThreadStopButton\s*\{[^}]*border-radius:\s*999px/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-subtitle\)\s*\{[^}]*overflow:\s*hidden/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-subtitle\)\s*\{[^}]*width:\s*100%/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-disclosure-summary-main\)\s*\{[^}]*flex:\s*1 1 auto/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-disclosure-copy\)\s*\{[^}]*overflow:\s*hidden/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-disclosure-title\)\s*\{[^}]*max-width:\s*100%/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-header-main\)\s*\{[^}]*overflow:\s*hidden/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-tool-disclosure-card-title-row\)\s*\{[^}]*max-width:\s*100%/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+:global\(\.velar-disclosure-content-inner-scrollable\)\s*\{[^}]*overflow-x:\s*hidden/su
  )
  assert.match(
    styles,
    /\.workerThreadSummaryCard\s+\.workerThreadNestedChat\s*\{[^}]*overflow-x:\s*hidden/su
  )
  assert.match(
    styles,
    /\.workerThreadNestedChat\s+:global\(\[data-message-role='user'\]\)\s*\{[^}]*justify-content:\s*flex-start/su
  )
  assert.match(
    styles,
    /\.workerThreadNestedChat\s+:global\(\[data-message-role='user'\]\s*>\s*div\)\s*\{[^}]*width:\s*100%/su
  )
  assert.match(
    styles,
    /\.workerThreadNestedChat\s+:global\(\[data-message-role='user'\]\s+p\)\s*\{[^}]*overflow-wrap:\s*anywhere/su
  )
  assert.match(styles, /\.workerThreadTitleGroup\s*\{[^}]*flex-1/su)
  assert.match(styles, /\.workerThreadTarget\s*\{[^}]*color:\s*var\(--foreground-secondary\)/su)
  assert.match(styles, /\.workerThreadSummaryText\s*\{[^}]*width:\s*100%/su)
  assert.match(styles, /\.workerThreadSummaryText\s*\{[^}]*max-width:\s*100%/su)
  assert.doesNotMatch(styles, /\.workerThreadTarget\s*\{[^}]*background:/su)
  assert.doesNotMatch(styles, /\.workerThreadTarget\s*\{[^}]*var\(--worker-thread-accent\)/su)
  assert.match(styles, /\.workerThreadStatusIcon\s*\{/u)
  assert.match(styles, /\.workerThreadStatusIconRunning\s*\{[^}]*color:\s*var\(--status-green\)/su)
  assert.match(
    styles,
    /\.workerThreadStatusIconRunning\s*\{[^}]*animation:\s*worker-thread-status-spin/su
  )
  assert.match(
    styles,
    /\.workerThreadStatusIconCompleted\s*\{[^}]*color:\s*var\(--status-green\)/su
  )
  assert.match(styles, /\.workerThreadStatusIconFailed\s*\{[^}]*color:\s*var\(--status-red\)/su)
  assert.match(styles, /\.workerThreadStatusIconWaiting\s*\{[^}]*color:\s*var\(--status-amber\)/su)
  assert.match(styles, /@keyframes worker-thread-status-spin/u)
  assert.doesNotMatch(styles, /\.workerThreadStatus\s*\{/u)
  assert.doesNotMatch(stageStyles, /\.workerThreadStage\s*\{/su)
  assert.match(
    stageStyles,
    /\.workerThreadStageTabDot\s*\{[^}]*background:\s*var\(--status-green\)/su
  )
  assert.doesNotMatch(stageStyles, /data-status='completed'[\s\S]*workerThreadStageTabDot/u)
  assert.doesNotMatch(stageStyles, /data-status='failed'[\s\S]*workerThreadStageTabDot/u)
  assert.doesNotMatch(stageStyles, /data-status='waiting'[\s\S]*workerThreadStageTabDot/u)
  assert.match(stageStyles, /\.workerThreadStageBody\s*\{[^}]*overflow-hidden/su)
  assert.match(
    stageStyles,
    /\.workerThreadStageBody\s+:global\(\.workerThreadNestedChatScrollable\)\s*\{[^}]*max-height:\s*none/su
  )
  assert.doesNotMatch(stageStyles, /\.workspaceStageSplitter\s*\{/su)
  assert.doesNotMatch(stageStyles, /\.workspaceStageSplitterBar/su)
  assert.doesNotMatch(stageStyles, /\.workerThreadStageHeader/su)
  assert.doesNotMatch(stageStyles, /\.workerThreadStageTitle/su)
  assert.doesNotMatch(stageStyles, /\.workerThreadStageMeta/su)
  assert.match(
    body,
    /import \{ ChatTranscript \} from '@components\/chat\/conversation\/layout\/ChatTranscript'/u
  )
  assert.match(body, /createWorkerThreadTranscriptMessages/u)
  assert.match(body, /<ChatTranscript/u)
  assert.doesNotMatch(body, /AssistantMessageSegments/u)
  assert.doesNotMatch(body, /MessageBubble/u)
  assert.doesNotMatch(body, /ToolActivityDisclosure/u)

  const summaryIndex = source.indexOf("'workerThreadSummaryGrid'")
  const bodyIndex = detailPanel.indexOf('<WorkerThreadThreadBody')

  assert.ok(summaryIndex >= 0)
  assert.ok(bodyIndex >= 0)
})

test('debug pane receives worker thread state for sub-agent export', () => {
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const debugSurface = readRendererFile('features/chat/surfaces/ChatDebugPaneSurface.tsx')
  const debugPane = readRendererFile('components/chat/panes/ChatDebugPane.tsx')
  const debugPanel = readRendererFile('components/debug/panel/ChatDebugPanel.tsx')
  const snapshotHook = readRendererFile('hooks/debug/useDebugSessionSnapshot.ts')

  assert.match(chatPage, /workerThreads=\{session\.workerThreads\}/u)
  assert.match(debugSurface, /workerThreads: ChatWorkerThread\[\]/u)
  assert.match(debugSurface, /workerThreads,\s*$/um)
  assert.match(debugPane, /workerThreads: ChatWorkerThread\[\]/u)
  assert.match(debugPanel, /workerThreads = \[\]/u)
  assert.match(debugPanel, /workerThreads,\s*$/um)
  assert.match(snapshotHook, /workerThreads: ChatWorkerThread\[\]/u)
})
