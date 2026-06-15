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

test('worker thread panel keeps inline summary cards and moves thread chat into the right detail panel', () => {
  const source = readRendererFile(
    'components/chat/conversation/worker-threads/WorkerThreadPanel.tsx'
  )
  const styles = readRendererFile('styles/components/chat/ChatWindow.module.css')

  assert.match(source, /const \[selectedThreadId, setSelectedThreadId\] = useState/u)
  assert.match(source, /'workerThreadSummaryGrid'/u)
  assert.match(source, /'workerThreadSummaryCard'/u)
  assert.match(source, /getWorkerThreadSummaryLabel/u)
  assert.match(source, /getWorkerThreadSummaryText/u)
  assert.match(source, /data-status=\{resolveWorkerThreadSummaryTone\(thread\)\}/u)
  assert.match(source, /setSelectedThreadId\(thread\.threadId\)/u)
  assert.match(source, /loadWorkerThreadDetail/u)
  assert.match(source, /workerThreadDetailLoading/u)
  assert.match(source, /className=\{styles\.workerThreadDetailPanel\}/u)
  assert.doesNotMatch(source, /ToolActivityDisclosure/u)
  assert.doesNotMatch(source, /WorkerThreadDagView/u)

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

  const summaryIndex = source.indexOf("'workerThreadSummaryGrid'")
  const detailPanelIndex = source.indexOf('workerThreadDetailPanel')
  const bodyIndex = source.indexOf('<WorkerThreadThreadBody', summaryIndex)

  assert.ok(summaryIndex >= 0)
  assert.ok(detailPanelIndex > summaryIndex)
  assert.ok(bodyIndex > detailPanelIndex)
})
