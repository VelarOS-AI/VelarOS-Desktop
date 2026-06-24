/**
 * @test-meta
 * title: 聊天流式工具状态
 * summary: 渲染层 · 钩子钩子：聊天流式工具状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { beforeEach, test } from 'bun:test'

import type { ChatContextEvidenceRecord, ContentBlock, ToolCallBlock } from '@velaros/core/types'

import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyNoticeToSession,
  applyToolCallToSession,
  applyToolMetadataToSession,
  applyToolProgressToSession,
  applyToolResultToSession,
} from '../../../renderer/src/hooks/chat/state/stream/chatStreamToolState'

const LS_SUPPRESS_CAPABILITY = 'velaros-desktop.chat.suppress-capability-auto-approval-notice.v1'

beforeEach(() => {
  const win = globalThis as { window?: { localStorage?: Storage } }
  try {
    win.window?.localStorage?.removeItem(LS_SUPPRESS_CAPABILITY)
  } catch {
    // ignore
  }
})

test('duplicate tool-call starts do not append duplicate blocks', () => {
  const session = createSession('session-duplicate-start', 1)
  const firstSession = applyToolCallToSession(session, {
    toolCallId: 'tool-1',
    toolName: 'run_command',
    args: { cmd: 'pwd' },
  })
  const secondSession = applyToolCallToSession(firstSession, {
    toolCallId: 'tool-1',
    toolName: 'run_command',
    args: { cmd: 'pwd' },
  })
  const toolBlocks = secondSession.messages
    .flatMap((message) => message.blocks)
    .filter((block): block is ToolCallBlock => block.type === 'tool-call')

  assert.equal(toolBlocks.length, 1)
  assert.equal(toolBlocks[0]?.toolCallId, 'tool-1')
  assert.equal(secondSession.trace.filter((event) => event.kind === 'tool-start').length, 1)
})

test('tool progress chunks append to the running tool block', () => {
  const session = applyToolCallToSession(createSession('session-tool-progress', 1), {
    toolCallId: 'tool-1',
    toolName: 'run_command',
    args: { cmd: 'bun test' },
  })

  const withFirstChunk = applyToolProgressToSession(session, {
    toolCallId: 'tool-1',
    chunk: 'running',
  })
  const withSecondChunk = applyToolProgressToSession(withFirstChunk, {
    toolCallId: 'tool-1',
    chunk: '\npassed',
  })
  const toolBlock = withSecondChunk.messages
    .flatMap((message) => message.blocks)
    .find((block): block is ToolCallBlock => block.type === 'tool-call')

  assert.equal(toolBlock?.progress, 'running\npassed')
})

test('tool metadata updates the matching running tool block', () => {
  const session = applyToolCallToSession(createSession('session-tool-metadata', 1), {
    toolCallId: 'tool-1',
    toolName: 'read_file',
    args: { path: 'package.json' },
  })

  const withMetadata = applyToolMetadataToSession(session, {
    toolCallId: 'tool-1',
    title: 'Reading package manifest',
    metadata: { path: 'package.json' },
  })
  const unchanged = applyToolMetadataToSession(withMetadata, {
    toolCallId: 'missing-tool',
    title: 'Should not render',
  })
  const toolBlock = unchanged.messages
    .flatMap((message) => message.blocks)
    .find((block): block is ToolCallBlock => block.type === 'tool-call')

  assert.equal(toolBlock?.title, 'Reading package manifest')
  assert.deepEqual(toolBlock?.metadata, { path: 'package.json' })
  assert.equal(unchanged.messages.length, withMetadata.messages.length)
})

test('show_widget results attach a widget artifact reference and hydrated snapshot', () => {
  const widgetCode = '<section data-widget="stream"><h1>Stream Widget</h1></section>'
  const session = applyToolCallToSession(createSession('session-widget-stream', 1), {
    toolCallId: 'widget-call-1',
    toolName: 'show_widget',
    args: {
      title: 'Stream Widget',
      widget_code: widgetCode,
    },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'widget-call-1',
    result: {
      kind: 'widget',
      title: 'Stream Widget',
    },
  })
  const toolBlock = nextSession.messages
    .flatMap((message) => message.blocks)
    .find((block): block is ToolCallBlock => block.type === 'tool-call')

  assert.deepEqual(toolBlock?.widgetArtifact, {
    artifactId: 'widget:widget-call-1',
    versionId: 'v1',
  })
  assert.equal(toolBlock?.widgetArtifactSnapshot?.htmlSource, widgetCode)
  assert.match(toolBlock?.widgetArtifactSnapshot?.compiledHtml ?? '', /data-widget="stream"/)
  assert.equal(toolBlock?.widgetArtifactSnapshot?.createdFromToolCallId, 'widget-call-1')
})

test('browser context mutation tools refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-browser', 1), {
    toolCallId: 'tool-1',
    toolName: 'enter_browser_site',
    args: { url: 'https://example.com' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { active: true },
    effects: { workspaceRefresh: true, browserContextChanged: true },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})

test('browser read-only tools do not refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-browser-read', 1), {
    toolCallId: 'tool-1',
    toolName: 'browser_read_file',
    args: { path: 'pages/home.json' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      content: '{}',
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
})

test('tool result evidence is appended to the runtime ledger and trace', () => {
  const session = applyToolCallToSession(createSession('session-evidence-ledger', 1), {
    toolCallId: 'tool-1',
    toolName: 'ws_read',
    args: { paths: ['/repo/src/app.ts'], maxChars: 20_000 },
  })
  const evidence: ChatContextEvidenceRecord[] = [
    {
      id: 'tool-1:file-read:0',
      toolCallId: 'tool-1',
      toolName: 'ws_read',
      kind: 'file-read',
      importance: 'pinned',
      lifecycle: 'pinned',
      createdAt: 123,
      summary: 'Fresh read /repo/src/app.ts @ rev-1',
      path: '/repo/src/app.ts',
      revision: 'rev-1',
      contentHash: 'fnv1a32:test',
      excerpt: 'export const answer = 42',
      score: 0.98,
    },
  ]

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { ok: true },
    evidence,
  })
  const toolFinish = nextSession.trace.find((event) => event.kind === 'tool-finish')

  assert.deepEqual(nextSession.runtime.evidenceLedger, evidence)
  assert.deepEqual(toolFinish?.evidence, evidence)
})

test('browser artifact writing tools refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-browser-artifacts', 1), {
    toolCallId: 'tool-1',
    toolName: 'browser_save_page_snapshot',
    args: {},
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { artifact: { relativePath: 'pages/home.json' } },
    effects: { workspaceRefresh: true, fileChanged: true },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})

test('workspace file mutation tools refresh workspace state after changes', () => {
  const session = applyToolCallToSession(createSession('session-workspace-write', 1), {
    toolCallId: 'tool-1',
    toolName: 'ws_apply_edit',
    args: { transactionId: 'tx-1' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      status: 'applied',
      transactionId: 'tx-1',
      changedFiles: ['/repo/src/main.ts'],
      oldRevisions: {},
      newRevisions: {},
    },
    effects: { workspaceRefresh: true, fileChanged: true },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})

test('workspace file dry runs do not refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-workspace-dry-run', 1), {
    toolCallId: 'tool-1',
    toolName: 'ws_prepare_edit',
    args: {
      operations: [{ operation: { type: 'replace_text', oldText: 'a', newText: 'b' } }],
      dryRun: true,
    },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      transactionId: 'tx-dry',
      status: 'prepared',
      patches: [],
      changedFiles: [],
      diff: '',
      changedLines: 0,
      risk: 'low',
      createdAt: Date.now(),
      baseSnapshots: [],
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
})

test('workspace file mutation tools skip refresh when result is unchanged', () => {
  const session = applyToolCallToSession(createSession('session-workspace-unchanged', 1), {
    toolCallId: 'tool-1',
    toolName: 'ws_apply_edit',
    args: { transactionId: 'tx-2' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      status: 'applied',
      transactionId: 'tx-2',
      changedFiles: [],
      oldRevisions: {},
      newRevisions: {},
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
})

test('successful workspace file moves refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-workspace-move', 1), {
    toolCallId: 'tool-1',
    toolName: 'move_file',
    args: { fromPath: 'src/old.ts', toPath: 'src/new.ts' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { fromPath: '/repo/src/old.ts', toPath: '/repo/src/new.ts', overwritten: false },
    effects: { workspaceRefresh: true, fileChanged: true },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})

test('office document creation does not refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-office-output', 1), {
    toolCallId: 'tool-1',
    toolName: 'create_word_document',
    args: { outputPath: 'docs/report.docx' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: {
      path: '/repo/docs/report.docx',
      bytes: 1024,
      created: true,
      changed: true,
      kind: 'docx',
    },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
})

test('workspace switch suggestions append once without refreshing workspace state', () => {
  const session = applyToolCallToSession(createSession('session-workspace-switch-suggestion', 1), {
    toolCallId: 'tool-1',
    toolName: 'workspace_roots',
    args: { action: 'switch', path: '/repo-b' },
  })
  const suggestion = {
    id: 'workspace-switch:/repo-b',
    path: '/repo-b',
    reason: 'Use this project for follow-up tools.',
    currentRoot: '/repo-a',
    requestedAt: 123,
  }
  const toolResult = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { action: 'switch', approved: true, deferred: true },
  })
  const nextSession = applyNoticeToSession(toolResult, {
    type: 'notice',
    kind: 'workspace-switch',
    payload: suggestion,
  })
  const repeatedSession = applyNoticeToSession(nextSession, {
    type: 'notice',
    kind: 'workspace-switch',
    payload: suggestion,
  })
  const suggestionBlocks = repeatedSession.messages
    .flatMap((message) => message.blocks)
    .filter(
      (block): block is Extract<ContentBlock, { type: 'workspace-switch-suggestion' }> =>
        block.type === 'workspace-switch-suggestion'
    )

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
  assert.equal(suggestionBlocks.length, 1)
  assert.equal(suggestionBlocks[0]?.suggestion.path, '/repo-b')
})

test('workspace auto approval is stored in session runtime once; not in message blocks', () => {
  const session = applyToolCallToSession(createSession('session-workspace-auto-approval', 1), {
    toolCallId: 'tool-1',
    toolName: 'workspace_roots',
    args: { action: 'add', path: '/repo-b' },
  })
  const notice = {
    id: 'workspace-auto-approval:add:/repo-b:123',
    path: '/repo-b',
    reason: 'Use this project for follow-up tools.',
    action: 'add' as const,
    message: '全局自动批准已允许加入并切换该工作区。',
    approvedAt: 123,
  }
  const toolResult = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { action: 'add', approved: true, switched: true, autoApproved: true },
    effects: { workspaceRefresh: true, workspaceMutated: true },
  })
  const nextSession = applyNoticeToSession(toolResult, {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: notice,
  })
  const otherNotice = { ...notice, id: 'workspace-auto-approval:add:/other:999', path: '/other' }
  const repeatedSession = applyNoticeToSession(nextSession, {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: otherNotice,
  })
  const noticeBlocks = repeatedSession.messages
    .flatMap((message) => message.blocks)
    .filter(
      (block): block is Extract<ContentBlock, { type: 'workspace-auto-approval' }> =>
        block.type === 'workspace-auto-approval'
    )

  assert.equal(nextSession.workspaceVersion, toolResult.workspaceVersion)
  assert.equal(noticeBlocks.length, 0)
  assert.equal(
    repeatedSession.runtime.stickyDockItems.find((i) => i.kind === 'workspace-auto-approval')
      ?.notice.path,
    '/repo-b'
  )
})

test('workspace auto approval can appear again in a different session', () => {
  const noticeA = {
    id: 'workspace-auto-approval:add:/a:1',
    path: '/a',
    reason: 'a',
    action: 'add' as const,
    message: 'msg',
    approvedAt: 1,
  }
  const noticeB = {
    id: 'workspace-auto-approval:add:/b:2',
    path: '/b',
    reason: 'b',
    action: 'add' as const,
    message: 'msg',
    approvedAt: 2,
  }

  const first = applyNoticeToSession(createSession('session-ws-a', 1), {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: noticeA,
  })
  const second = applyNoticeToSession(createSession('session-ws-b', 1), {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: noticeB,
  })

  assert.equal(
    first.runtime.stickyDockItems.find((i) => i.kind === 'workspace-auto-approval')?.notice.path,
    '/a'
  )
  assert.equal(
    second.runtime.stickyDockItems.find((i) => i.kind === 'workspace-auto-approval')?.notice.path,
    '/b'
  )
})

test('capability auto approval notices append once', () => {
  const session = applyToolCallToSession(createSession('session-capability-auto-approval', 1), {
    toolCallId: 'tool-1',
    toolName: 'tool_map',
    args: {
      op: 'replace',
      pageIn: ['capability:workspace-execute'],
      reason: 'Need command execution',
    },
  })
  const notice = {
    id: 'capability-auto-approval:workspace-execute:none:123',
    categories: ['workspace-execute' as const],
    promptFeatures: [],
    reason: 'Need command execution',
    message: '全局自动批准已允许这次按需能力请求。',
    approvedAt: 123,
  }
  const toolResult = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { enabled: true, approved: true, autoApproved: true },
  })
  const nextSession = applyNoticeToSession(toolResult, {
    type: 'notice',
    kind: 'capability-auto-approval',
    payload: notice,
  })
  const repeatedSession = applyNoticeToSession(nextSession, {
    type: 'notice',
    kind: 'capability-auto-approval',
    payload: notice,
  })
  const noticeBlocks = repeatedSession.messages
    .flatMap((message) => message.blocks)
    .filter(
      (block): block is Extract<ContentBlock, { type: 'capability-auto-approval' }> =>
        block.type === 'capability-auto-approval'
    )

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion)
  assert.equal(noticeBlocks.length, 1)
  assert.deepEqual(noticeBlocks[0]?.notice.categories, ['workspace-execute'])
})

test('non-blocking user action card notices render in-place and mirror into sticky dock', () => {
  const card = {
    id: 'user-action-card:browser:123',
    title: '开启 Browser Use',
    description: '当前任务需要浏览器插件。',
    tone: 'warning' as const,
    icon: 'plugin' as const,
    blocking: false,
    actions: [
      {
        kind: 'enable_prompt_features' as const,
        label: '开启插件',
        icon: 'plugin' as const,
        promptFeatures: ['browser'],
        disableAfterClick: false,
      },
    ],
    createdAt: 123,
  }
  const session = createSession('session-user-action-card', 1)
  const nextSession = applyNoticeToSession(session, {
    type: 'notice',
    kind: 'user-action-card',
    payload: card,
  })
  const repeatedSession = applyNoticeToSession(nextSession, {
    type: 'notice',
    kind: 'user-action-card',
    payload: card,
  })

  const cardBlocks = repeatedSession.messages.flatMap((message) =>
    message.blocks.filter((block) => block.type === 'user-action-card')
  )

  assert.equal(repeatedSession.messages.length, 1)
  assert.equal(cardBlocks.length, 1)
  assert.equal(cardBlocks[0]?.type === 'user-action-card' ? cardBlocks[0].card.id : null, card.id)
  assert.equal(repeatedSession.runtime.stickyDockItems.length, 1)
  assert.equal(repeatedSession.runtime.stickyDockItems[0]?.kind, 'user-action-card')
  assert.equal(
    repeatedSession.runtime.stickyDockItems[0]?.kind === 'user-action-card'
      ? repeatedSession.runtime.stickyDockItems[0].card.actions[0]?.kind
      : null,
    'enable_prompt_features'
  )
})
