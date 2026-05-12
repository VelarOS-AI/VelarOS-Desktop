import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodingSessionSnapshot } from '../../../main/tools/ToolTypes'
import type { WorkspaceCommandResult } from '../../../shared/types'
import { CodingSessionTracker } from '../../../main/agent/CodingSessionTracker'

test('CodingSessionTracker merges isolated worker snapshots into parent state', () => {
  const parent = new CodingSessionTracker(['general'])
  const workerSnapshot: CodingSessionSnapshot = {
    modifiedPaths: ['src/main.ts'],
    hasWorkspaceEdits: true,
    hasWorkspaceInspection: true,
    needsChangeInspection: false,
    needsVerificationCommand: false,
    reminderIssuedForCurrentEdits: true,
    verificationReminderIssuedForCurrentEdits: true,
    latestVerificationStatus: 'passed',
    activeVerificationFailure: null,
  }

  parent.mergeSnapshot(workerSnapshot)

  assert.deepEqual(parent.getSnapshot(), {
    modifiedPaths: ['src/main.ts'],
    hasWorkspaceEdits: true,
    hasWorkspaceInspection: true,
    needsChangeInspection: false,
    needsVerificationCommand: false,
    reminderIssuedForCurrentEdits: true,
    verificationReminderIssuedForCurrentEdits: true,
    latestVerificationStatus: 'passed',
    activeVerificationFailure: null,
  })
})

test('CodingSessionTracker keeps worker verification failures after merge', () => {
  const parent = new CodingSessionTracker(['general'])

  parent.mergeSnapshot({
    modifiedPaths: ['src/failing.ts'],
    hasWorkspaceEdits: true,
    hasWorkspaceInspection: false,
    needsChangeInspection: true,
    needsVerificationCommand: false,
    reminderIssuedForCurrentEdits: false,
    verificationReminderIssuedForCurrentEdits: false,
    latestVerificationStatus: 'failed',
    activeVerificationFailure: {
      command: 'bun test',
      status: 'failed',
      issues: ['expected true to be false'],
    },
  })

  const snapshot = parent.getSnapshot()
  assert.equal(snapshot.latestVerificationStatus, 'failed')
  assert.deepEqual(snapshot.activeVerificationFailure, {
    command: 'bun test',
    status: 'failed',
    issues: ['expected true to be false'],
  })
  assert.equal(snapshot.needsChangeInspection, true)
  assert.equal(snapshot.needsVerificationCommand, false)
})

test('CodingSessionTracker tracks enabled prompt features independently from categories', () => {
  const tracker = new CodingSessionTracker(['general'], ['widget'])

  assert.equal(tracker.hasPromptFeatureAccess('widget'), true)
  assert.equal(tracker.hasPromptFeatureAccess('browser'), false)

  tracker.enablePromptFeatures?.(['browser', 'office-pdf-convert'])

  const enabledFeatures = tracker.getEnabledPromptFeatures?.() ?? []
  assert.deepEqual([...enabledFeatures].sort(), ['browser', 'office-pdf-convert', 'widget'])
})

test('CodingSessionTracker tracks session-level tool category approvals', () => {
  const tracker = new CodingSessionTracker(['general', 'office'], ['office-document'])

  assert.equal(tracker.hasSessionToolCategoryApproval?.('office'), false)
  assert.deepEqual(tracker.grantSessionToolCategoryApproval?.('office'), ['office'])
  assert.equal(tracker.hasSessionToolCategoryApproval?.('office'), true)
  assert.deepEqual(tracker.getSessionApprovedToolCategories?.(), ['office'])
})

test('CodingSessionTracker does not mark skipped office tools as edits', () => {
  const tracker = new CodingSessionTracker(['general', 'office'], ['office-document'])

  tracker.recordToolResult('create_word_document', {
    approved: false,
    skipped: true,
    changed: false,
  })

  assert.equal(tracker.getSnapshot().hasWorkspaceEdits, false)
})

test('CodingSessionTracker keeps successful office output out of coding verification flow', () => {
  const tracker = new CodingSessionTracker(['general', 'office'], ['office-document'])

  tracker.recordToolResult('create_word_document', {
    path: '/tmp/session/我的第一份文档.docx',
    bytes: 9500,
    created: true,
    changed: true,
    kind: 'docx',
  })

  assert.equal(tracker.getSnapshot().hasWorkspaceEdits, false)
  assert.equal(tracker.getSnapshot().needsVerificationCommand, false)
  assert.equal(tracker.consumePostEditReminderMessage(), null)
})

test('CodingSessionTracker ignores plain document writes for code verification reminders', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])

  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['/tmp/session/会议纪要.md'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(tracker.getSnapshot().hasWorkspaceEdits, false)
  assert.equal(tracker.getSnapshot().needsVerificationCommand, false)
  assert.equal(tracker.consumePostEditReminderMessage(), null)

  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['/tmp/project/src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(tracker.getSnapshot().hasWorkspaceEdits, true)
  assert.equal(tracker.getSnapshot().needsVerificationCommand, true)
})

test('CodingSessionTracker blocks reloading already enabled prompt features', () => {
  const tracker = new CodingSessionTracker(['general', 'office'], ['office-document'])

  assert.equal(
    tracker.getRedundantToolCallMessage?.('enable_tool_categories', {
      promptFeatures: ['office-document'],
      reason: 'Need Word output',
    }),
    null
  )

  tracker.grantSessionToolCategoryApproval?.('office')

  assert.match(
    tracker.getRedundantToolCallMessage?.('enable_tool_categories', {
      promptFeatures: ['office-document'],
      reason: 'Need Word output',
    }) ?? '',
    /无需重复加载/
  )
})

test('CodingSessionTracker blocks identical repeated plan updates', () => {
  const tracker = new CodingSessionTracker(['general'])
  const args = {
    plan: [
      {
        step: '申请 Office Word 文档生成能力',
        status: 'completed',
      },
      {
        step: '生成格式规范的 Word 毕业论文文档',
        status: 'in_progress',
      },
    ],
  }

  tracker.recordToolCallResult?.('update_plan', args, { updated: true })

  assert.match(
    tracker.getRedundantToolCallMessage?.('update_plan', {
      explanation: 'same visible plan again',
      plan: args.plan,
    }) ?? '',
    /重复计划更新/
  )
})

test('CodingSessionTracker suppresses repeated passed verification commands for the same edits', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordToolResult('run_command', createCommandResult('bun run typecheck:node'))
  tracker.recordToolCallResult?.(
    'run_command',
    { command: 'bun run typecheck:node 2>&1 | head -80' },
    createCommandResult('bun run typecheck:node')
  )

  assert.match(
    tracker.getRedundantToolCallMessage?.('run_command', {
      command: 'bun run typecheck:node',
    }) ?? '',
    /已经成功运行过相同的验证步骤/
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('run_command', {
      command: 'bun test',
    }),
    null
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('run_command', {
      command: 'bun run typecheck:node',
      allowRepeat: true,
    }),
    null
  )
})

test('CodingSessionTracker allows the same verification command after new edits', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordToolResult('run_command', createCommandResult('bun run typecheck:node'))
  tracker.recordToolCallResult?.(
    'run_command',
    { command: 'bun run typecheck:node' },
    createCommandResult('bun run typecheck:node')
  )
  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(
    tracker.getRedundantToolCallMessage?.('run_command', {
      command: 'bun run typecheck:node',
    }),
    null
  )
})

test('CodingSessionTracker post-edit reminder defers verification to final cleanup', () => {
  const tracker = new CodingSessionTracker([
    'workspace-edit',
    'workspace-inspect',
    'workspace-execute',
  ])
  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  const reminder = tracker.consumePostEditReminderMessage() ?? ''

  assert.match(reminder, /不要因为这条提醒立刻运行 typecheck\/test\/lint\/build/)
  assert.match(reminder, /read_files/)
  assert.match(reminder, /velaros_workspace_prepare_edit/)
  assert.match(reminder, /验证只放在最终收尾阶段运行一次/)
})

test('CodingSessionTracker tracks final verification reminders separately from post-edit reminders', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(tracker.getSnapshot().verificationReminderIssuedForCurrentEdits, false)

  tracker.recordVerificationReminderIssued()

  assert.equal(tracker.getSnapshot().verificationReminderIssuedForCurrentEdits, true)
  assert.equal(tracker.getSnapshot().reminderIssuedForCurrentEdits, false)

  tracker.recordToolResult('velaros_workspace_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(tracker.getSnapshot().verificationReminderIssuedForCurrentEdits, false)
})

function createCommandResult(command: string): WorkspaceCommandResult {
  return {
    command,
    cwd: '/tmp/project',
    exitCode: 0,
    signal: null,
    stdout: '',
    stderr: '',
    durationMs: 10,
    timedOut: false,
    truncated: false,
    success: true,
    verification: {
      kind: 'typecheck',
      status: 'passed',
      issues: [],
    },
  }
}
