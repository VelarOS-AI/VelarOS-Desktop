import assert from 'node:assert/strict'

import { beforeEach, test } from 'bun:test'

import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  applyNoticeToSession,
  applyToolCallToSession,
  applyToolResultToSession,
} from '../../../renderer/src/hooks/chat/state/stream/chatStreamToolState'
import type { ChatContextEvidenceRecord, ContentBlock, ToolCallBlock } from '../../../shared/types'

import '../../../shared/extensions'

const LS_SUPPRESS_CAPABILITY = 'velaros-desktop.chat.suppress-capability-auto-approval-notice.v1'
const LS_SUPPRESS_WORKSPACE = 'velaros-desktop.chat.suppress-workspace-auto-approval-notice.v1'

beforeEach(() => {
  const win = globalThis as { window?: { localStorage?: Storage } }
  try {
    win.window?.localStorage?.removeItem(LS_SUPPRESS_CAPABILITY)
    win.window?.localStorage?.removeItem(LS_SUPPRESS_WORKSPACE)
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

test('browser context mutation tools refresh session workspace state', () => {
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

test('browser read-only tools do not refresh session workspace state', () => {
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
    toolName: 'velaros_workspace_read',
    args: { path: '/repo/src/app.ts' },
  })
  const evidence: ChatContextEvidenceRecord[] = [
    {
      id: 'tool-1:file-read:0',
      toolCallId: 'tool-1',
      toolName: 'velaros_workspace_read',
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

test('browser artifact writing tools refresh session workspace state', () => {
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

test('workspace file mutation tools refresh session workspace state after changes', () => {
  const session = applyToolCallToSession(createSession('session-workspace-write', 1), {
    toolCallId: 'tool-1',
    toolName: 'velaros_workspace_apply_edit',
    args: { transactionId: 'tx-1' },
  })

  const nextSession = applyToolResultToSession(session, {
    toolCallId: 'tool-1',
    result: { status: 'applied', transactionId: 'tx-1', changedFiles: ['/repo/src/main.ts'], oldRevisions: {}, newRevisions: {} },
    effects: { workspaceRefresh: true, fileChanged: true },
  })

  assert.equal(nextSession.workspaceVersion, session.workspaceVersion + 1)
})

test('workspace file dry runs do not refresh session workspace state', () => {
  const session = applyToolCallToSession(createSession('session-workspace-dry-run', 1), {
    toolCallId: 'tool-1',
    toolName: 'velaros_workspace_prepare_edit',
    args: { operations: [{ operation: { type: 'replace_text', oldText: 'a', newText: 'b' } }], dryRun: true },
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
    toolName: 'velaros_workspace_apply_edit',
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

test('successful workspace file moves refresh session workspace state', () => {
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

test('office document creation does not refresh session workspace state', () => {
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
    toolName: 'manage_workspace_roots',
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

test('workspace auto approval notices append once and refresh workspace state', () => {
  const session = applyToolCallToSession(createSession('session-workspace-auto-approval', 1), {
    toolCallId: 'tool-1',
    toolName: 'manage_workspace_roots',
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
  const repeatedSession = applyNoticeToSession(nextSession, {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: notice,
  })
  const noticeBlocks = repeatedSession.messages
    .flatMap((message) => message.blocks)
    .filter(
      (block): block is Extract<ContentBlock, { type: 'workspace-auto-approval' }> =>
        block.type === 'workspace-auto-approval'
    )

  assert.equal(nextSession.workspaceVersion, toolResult.workspaceVersion)
  assert.equal(noticeBlocks.length, 1)
  assert.equal(noticeBlocks[0]?.notice.path, '/repo-b')
})

test('capability auto approval notices append once', () => {
  const session = applyToolCallToSession(createSession('session-capability-auto-approval', 1), {
    toolCallId: 'tool-1',
    toolName: 'enable_tool_categories',
    args: { categories: ['workspace-execute'], reason: 'Need command execution' },
  })
  const notice = {
    id: 'capability-auto-approval:workspace-execute:none:123',
    categories: ['workspace-execute' as const],
    promptFeatures: [] as never[],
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

test('workspace auto approval notice only persists globally once when localStorage is available', () => {
  const win = globalThis as { window?: { localStorage?: Storage } }
  if (!win.window?.localStorage) {
    return
  }

  const notice = {
    id: 'workspace-auto-approval:add:/repo-once:99',
    path: '/repo-once',
    reason: 'test',
    action: 'add' as const,
    message: '全局自动批准',
    approvedAt: 99,
  }

  const first = applyNoticeToSession(createSession('session-ws-global-a', 1), {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: notice,
  })
  assert.equal(win.window.localStorage.getItem(LS_SUPPRESS_WORKSPACE), '1')
  assert.equal(
    first.messages
      .flatMap((message) => message.blocks)
      .filter((block) => block.type === 'workspace-auto-approval').length,
    1
  )

  const second = applyNoticeToSession(createSession('session-ws-global-b', 1), {
    type: 'notice',
    kind: 'workspace-auto-approval',
    payload: { ...notice, id: 'workspace-auto-approval:add:/other:100' },
  })
  assert.equal(
    second.messages
      .flatMap((message) => message.blocks)
      .filter((block) => block.type === 'workspace-auto-approval').length,
    0
  )
})
