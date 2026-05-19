import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildTargetSnapshotLedgerPayload,
  buildTargetSnapshotSummary,
  formatTargetDomOutline,
  formatTargetRuntimeSnapshotForPrompt,
} from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import type { SelfIterationTargetRuntimeSnapshot } from '../../../../shared/types'

const snapshot: SelfIterationTargetRuntimeSnapshot = {
  generatedAt: Date.parse('2026-04-28T08:00:00.000Z'),
  target: {
    status: 'running',
    command: 'bun run dev',
    cwd: '/tmp/project',
    workspace: null,
    pid: 123,
    remoteDebuggingPort: 9222,
    startedAt: 1,
    updatedAt: 2,
    exitedAt: null,
    exitCode: null,
    signal: null,
    logPath: '/tmp/project/.data/self-iteration-target/runtime.log',
    recentOutput: 'ready',
    error: null,
  },
  debugPort: 9222,
  pages: [
    {
      id: 'page-1',
      type: 'page',
      title: 'VelarOS',
      url: 'http://localhost:5200/',
      webSocketDebuggerUrl: 'ws://localhost:9222/devtools/page/page-1',
    },
  ],
  selectedPageId: 'page-1',
  title: 'VelarOS',
  url: 'http://localhost:5200/',
  readyState: 'complete',
  viewport: {
    x: 0,
    y: 0,
    width: 1200,
    height: 800,
  },
  screenshot: {
    dataUrl: 'data:image/png;base64,abc123',
    width: 1200,
    height: 800,
    capturedAt: 3,
  },
  domOutline: [
    {
      depth: 0,
      tag: 'main',
      role: 'main',
      label: null,
      id: 'root',
      className: 'app shell',
      clickable: false,
      visible: true,
      bounds: null,
    },
    {
      depth: 1,
      tag: 'button',
      role: 'button',
      label: 'Run closed loop',
      id: 'closed-loop',
      className: 'primary action',
      clickable: true,
      visible: true,
      bounds: null,
    },
    {
      depth: 1,
      tag: 'div',
      role: null,
      label: 'Hidden drawer',
      id: 'hidden',
      className: null,
      clickable: false,
      visible: false,
      bounds: null,
    },
  ],
  consoleEntries: [
    {
      id: 'console-1',
      level: 'warn',
      message: 'slow render',
      timestamp: 4,
    },
  ],
  runtimeErrors: [
    {
      message: 'Uncaught TypeError: boom',
      timestamp: 5,
    },
  ],
  error: null,
}

test('formatTargetDomOutline preserves visible metadata for inspection panels', () => {
  const outline = formatTargetDomOutline(snapshot)

  assert.ok(outline.includes('<main> role=main #root .app.shell'))
  assert.ok(
    outline.includes(
      '<button> role=button #closed-loop .primary.action clickable "Run closed loop"'
    )
  )
  assert.ok(outline.includes('<div> #hidden hidden "Hidden drawer"'))
})

test('formatTargetRuntimeSnapshotForPrompt includes runtime evidence and hides invisible DOM', () => {
  const prompt = formatTargetRuntimeSnapshotForPrompt(snapshot)

  assert.ok(prompt.includes('[分身运行快照]'))
  assert.ok(prompt.includes('调试端口：9222'))
  assert.ok(prompt.includes('运行时错误：\n- Uncaught TypeError: boom'))
  assert.ok(prompt.includes('最近控制台：\n[warn] slow render'))
  assert.ok(prompt.includes('<button> role=button #closed-loop clickable "Run closed loop"'))
  assert.ok(!prompt.includes('Hidden drawer'))
})

test('target snapshot summary and ledger payload keep compact counts', () => {
  assert.equal(
    buildTargetSnapshotSummary(snapshot),
    'url: http://localhost:5200/ · ready：complete · 页面：1 · DOM：3 · 控制台：1 · 错误：1 · 截图：1200x800'
  )

  assert.deepEqual(buildTargetSnapshotLedgerPayload(snapshot), {
    available: true,
    generatedAt: snapshot.generatedAt,
    debugPort: 9222,
    selectedPageId: 'page-1',
    title: 'VelarOS',
    url: 'http://localhost:5200/',
    readyState: 'complete',
    pageCount: 1,
    domCount: 3,
    consoleCount: 1,
    runtimeErrorCount: 1,
    hasScreenshot: true,
    screenshotWidth: 1200,
    screenshotHeight: 800,
    error: null,
  })
})

test('target snapshot helpers handle unavailable snapshots', () => {
  assert.equal(formatTargetDomOutline(null), '')
  assert.equal(formatTargetRuntimeSnapshotForPrompt(null), '分身运行快照：不可用')
  assert.equal(buildTargetSnapshotSummary(null), '分身运行快照不可用')
  assert.deepEqual(buildTargetSnapshotLedgerPayload(null), { available: false })
})
