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

test('worker thread panel keeps inline summary cards and delegates detail to workspace stage', () => {
  const source = readRendererFile(
    'components/chat/conversation/worker-threads/WorkerThreadPanel.tsx'
  )
  const stage = readRendererFile(
    'components/chat/conversation/worker-threads/WorkerThreadStage.tsx'
  )
  const chrome = readRendererFile('features/chat/surfaces/ChatWorkspaceStageChrome.tsx')
  const styles = readRendererFile('styles/components/chat/ChatWindow.module.css')
  const stageStyles = readRendererFile('styles/features/chat/ChatWorkspaceStageChrome.module.css')

  assert.match(source, /selectedThreadId\?: LooseOptional<string>/u)
  assert.match(source, /onOpenThread\?: \(threadId: string\) => void/u)
  assert.match(source, /'workerThreadSummaryGrid'/u)
  assert.match(source, /'workerThreadSummaryCard'/u)
  assert.match(source, /getWorkerThreadSummaryLabel/u)
  assert.match(source, /getWorkerThreadSummaryText/u)
  assert.match(source, /data-status=\{resolveWorkerThreadSummaryTone\(thread\)\}/u)
  assert.match(source, /onOpenThread\?\.\(thread\.threadId\)/u)
  assert.doesNotMatch(source, /loadWorkerThreadDetail/u)
  assert.doesNotMatch(source, /workerThreadDetailOverlay/u)
  assert.doesNotMatch(source, /workerThreadDetailPanel/u)
  assert.doesNotMatch(source, /ToolActivityDisclosure/u)
  assert.doesNotMatch(source, /WorkerThreadDagView/u)

  assert.match(stage, /loadWorkerThreadDetail/u)
  assert.match(stage, /className=\{stageStyles\.workerThreadStage\}/u)
  assert.match(stage, /className=\{workbenchStyles\.editorTabBar\}/u)
  assert.match(stage, /className=\{workbenchStyles\.editorTabScroller\}/u)
  assert.match(stage, /role="tablist"/u)
  assert.match(stage, /threads\.map/u)
  assert.match(stage, /onSelectThread\(thread\.threadId\)/u)
  assert.match(stage, /<WorkerThreadThreadBody/u)
  assert.match(stage, /shouldScrollThreadBody/u)

  assert.match(chrome, /LazyChatWorkerThreadStage/u)
  assert.match(chrome, /selectedWorkerThreadId\?: LooseOptional<string>/u)
  assert.match(chrome, /workerThreads\?: ChatWorkerThread\[\]/u)
  assert.match(chrome, /const hasWorkerThreadStage = !!selectedWorkerThread/u)
  assert.match(chrome, /const hasWorkspaceStageControls = hasProjectStage \|\| hasSystemFileStage/u)
  assert.match(chrome, /const \[isWorkspaceStageFilePanelOpen,\s*setIsWorkspaceStageFilePanelOpen\] = useState\(false\)/u)
  assert.match(chrome, /const \[isWorkspaceStageOpen,\s*setIsWorkspaceStageOpen\] = useState\(false\)/u)
  assert.match(chrome, /setIsWorkspaceStageOpen\(true\)/u)
  assert.match(chrome, /<LazyChatWorkerThreadStage/u)
  assert.doesNotMatch(chrome, /data-active=\{hasWorkerThreadStage/u)

  assert.match(styles, /\.workerThreadPanel\s*\{[^}]*background:\s*transparent/su)
  assert.match(styles, /\.workerThreadPanel\s*\{[^}]*border:\s*0/su)
  assert.match(styles, /\.workerThreadPanelViewport\s*\{[^}]*overflow:\s*visible/su)
  assert.doesNotMatch(styles, /\.workerThreadPanelViewport\s*\{[^}]*max-height/su)
  assert.doesNotMatch(styles, /\.workerThreadSummaryCard\s*\{[^}]*min-height:\s*118px/su)
  assert.match(styles, /\.workerThreadSummaryCard\s*\{[^}]*--worker-thread-accent:\s*var\(--status-blue\)/su)
  assert.match(styles, /\.workerThreadSummaryCard\[data-status='completed'\]\s*\{[^}]*--worker-thread-accent:\s*var\(--status-green\)/su)
  assert.match(styles, /\.workerThreadSummaryCard\[data-status='failed'\]\s*\{[^}]*--worker-thread-accent:\s*var\(--status-red\)/su)
  assert.match(styles, /\.workerThreadSummaryCard\[data-status='waiting'\]\s*\{[^}]*--worker-thread-accent:\s*var\(--status-amber\)/su)
  assert.match(styles, /\.workerThreadSummaryLabel\s*\{[^}]*color:\s*var\(--worker-thread-accent\)/su)
  assert.match(stageStyles, /\.workerThreadStage\s*\{[^}]*flex-1/su)
  assert.match(stageStyles, /\.workerThreadStageBody\s*\{[^}]*overflow:\s*hidden/su)

  const summaryIndex = source.indexOf("'workerThreadSummaryGrid'")
  const bodyIndex = stage.indexOf('<WorkerThreadThreadBody')

  assert.ok(summaryIndex >= 0)
  assert.ok(bodyIndex >= 0)
})
