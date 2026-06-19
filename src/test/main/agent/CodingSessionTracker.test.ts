/**
 * @test-meta
 * title: 编码会话跟踪器
 * summary: 主进程 · 智能体：验证编码会话跟踪器的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { AutoVerificationMode, WorkspaceCommandResult } from '@velaros/core/types'

import { CodingSessionTracker } from '../../../main/agent/CodingSessionTracker'
import type { CodingSessionSnapshot } from '../../../main/tools/ToolTypes'

function consumeFinishingReminder(
  tracker: CodingSessionTracker,
  opts?: { autoVerificationMode?: AutoVerificationMode }
): Nullable<string> {
  const sched = tracker.getReminderScheduler()
  const result = sched.consume('finishing', tracker.buildReminderInput(opts))
  tracker.finalizeReminderConsumeResult(result)
  return result?.text ?? null
}

function consumeVerificationFailedReminder(
  tracker: CodingSessionTracker,
  opts?: { autoVerificationMode?: AutoVerificationMode }
): Nullable<string> {
  const sched = tracker.getReminderScheduler()
  const result = sched.consume('verification-failed', tracker.buildReminderInput(opts))
  tracker.finalizeReminderConsumeResult(result)
  return result?.text ?? null
}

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
    consecutiveVerificationFailures: 0,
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

test('CodingSessionTracker enables widget prompt guidance by default', () => {
  const tracker = new CodingSessionTracker(['general'])

  assert.equal(tracker.hasPromptFeatureAccess('widget'), true)
  assert.deepEqual(tracker.getEnabledPromptFeatures(), ['widget'])
})

test('CodingSessionTracker tracks session-level tool category approvals', () => {
  const tracker = new CodingSessionTracker(['general', 'office'], ['office-document'])

  assert.equal(tracker.hasSessionToolCategoryApproval?.('office'), false)
  assert.deepEqual(tracker.grantSessionToolCategoryApproval?.('office'), ['office'])
  assert.equal(tracker.hasSessionToolCategoryApproval?.('office'), true)
  assert.deepEqual(tracker.getSessionApprovedToolCategories?.(), ['office'])
})

test('CodingSessionTracker switches exclusively between system, project, and browser tool spaces', () => {
  const tracker = new CodingSessionTracker(['general', 'system-control'])

  assert.equal(tracker.hasToolCategoryAccess('system-control'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), false)
  assert.equal(tracker.hasToolCategoryAccess('browser'), false)

  tracker.enterProjectWorkspaceToolMode('enter project workspace')

  assert.equal(tracker.hasToolCategoryAccess('system-control'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-execute'), true)
  assert.equal(tracker.hasToolCategoryAccess('browser'), false)

  tracker.enterBrowserToolMode('enter browser workspace')

  assert.equal(tracker.hasToolCategoryAccess('system-control'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-execute'), false)
  assert.equal(tracker.hasToolCategoryAccess('browser'), true)

  tracker.enterSystemWorkspaceToolMode('enter system workspace')

  assert.equal(tracker.hasToolCategoryAccess('system-control'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-execute'), false)
  assert.equal(tracker.hasToolCategoryAccess('browser'), false)
})

test('CodingSessionTracker suspends local workspace categories while browser mode is active', () => {
  const tracker = new CodingSessionTracker([
    'general',
    'system-control',
    'workspace-inspect',
    'workspace-edit',
    'code-intelligence',
    'web',
    'office',
  ])

  tracker.enterBrowserToolMode('enter browser')

  assert.equal(tracker.hasToolCategoryAccess('browser'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), false)
  assert.equal(tracker.hasToolCategoryAccess('code-intelligence'), false)
  assert.equal(tracker.hasToolCategoryAccess('system-control'), false)
  assert.equal(tracker.hasToolCategoryAccess('office'), false)
  assert.equal(tracker.hasToolCategoryAccess('web'), false)

  tracker.leaveBrowserToolMode(true, 'leave browser')

  assert.equal(tracker.hasToolCategoryAccess('browser'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-execute'), true)
  assert.equal(tracker.hasToolCategoryAccess('code-intelligence'), true)
  assert.equal(tracker.hasToolCategoryAccess('system-control'), false)
  assert.equal(tracker.hasToolCategoryAccess('office'), false)
  assert.equal(tracker.hasToolCategoryAccess('web'), true)
})

test('CodingSessionTracker restores system workspace mode after browser mode when no project root exists', () => {
  const tracker = new CodingSessionTracker([
    'general',
    'system-control',
    'workspace-inspect',
    'office',
  ])

  tracker.enterBrowserToolMode('enter browser')
  tracker.leaveBrowserToolMode(false, 'leave browser')

  assert.equal(tracker.hasToolCategoryAccess('browser'), false)
  assert.equal(tracker.hasToolCategoryAccess('system-control'), true)
  assert.equal(tracker.hasToolCategoryAccess('workspace-inspect'), false)
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), false)
  assert.equal(tracker.hasToolCategoryAccess('office'), true)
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
  assert.equal(consumeFinishingReminder(tracker), null)
})

test('CodingSessionTracker ignores plain document writes for code verification reminders', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])

  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['/tmp/session/会议纪要.md'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(tracker.getSnapshot().hasWorkspaceEdits, false)
  assert.equal(tracker.getSnapshot().needsVerificationCommand, false)
  assert.equal(consumeFinishingReminder(tracker), null)

  tracker.recordToolResult('ws_apply_edit', {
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
    tracker.getRedundantToolCallMessage?.('tool_replace', {
      pageIn: ['plugin:office-document'],
      reason: 'Need Word output',
    }),
    null
  )

  tracker.grantSessionToolCategoryApproval?.('office')

  assert.match(
    tracker.getRedundantToolCallMessage?.('tool_replace', {
      pageIn: ['plugin:office-document'],
      reason: 'Need Word output',
    }) ?? '',
    /无需重复加载/
  )
})

test('CodingSessionTracker does not block distinct tool_map find searches', () => {
  const tracker = new CodingSessionTracker(['general'])

  tracker.recordToolCallResult(
    'tool_map',
    {
      op: 'find',
      query: 'workspace read project',
      kind: 'tool',
      categoryIds: ['workspace'],
      limit: 12,
    },
    { pages: [] }
  )

  assert.equal(
    tracker.getRedundantToolCallMessage?.('tool_map', {
      op: 'find',
      query: 'project roots',
      kind: 'tool',
      categoryIds: ['general'],
      limit: 12,
    }),
    null
  )
  assert.match(
    tracker.getRedundantToolCallMessage?.('tool_map', {
      op: 'find',
      query: 'workspace read project',
      kind: 'tool',
      categoryIds: ['workspace'],
      limit: 12,
    }) ?? '',
    /重复工具空间操作/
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
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordToolResult('ws_run_command', createCommandResult('bun run scripts:run typecheck:node'))
  tracker.recordToolCallResult?.(
    'ws_run_command',
    { command: 'bun run scripts:run typecheck:node 2>&1 | head -80' },
    createCommandResult('bun run scripts:run typecheck:node')
  )

  assert.match(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun run scripts:run typecheck:node',
    }) ?? '',
    /已经成功运行过相同的验证步骤/
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun test',
    }),
    null
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun run scripts:run typecheck:node',
      allowRepeat: true,
    }),
    null
  )
})

test('CodingSessionTracker suppresses repeated verification commands covered by prior shell segments', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/foo.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordToolCallResult?.(
    'ws_run_command',
    { command: 'cd /repo && bun test src/foo.test.ts 2>&1 | head -80' },
    createCommandResult('cd /repo && bun test src/foo.test.ts 2>&1 | head -80')
  )

  assert.match(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun test src/foo.test.ts',
    }) ?? '',
    /已经成功运行过相同的验证步骤/
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun test src/bar.test.ts',
    }),
    null
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun',
    }),
    null
  )
  assert.equal(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun test',
    }),
    null
  )
})

test('CodingSessionTracker allows the same verification command after new edits', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordToolResult('ws_run_command', createCommandResult('bun run scripts:run typecheck:node'))
  tracker.recordToolCallResult?.(
    'ws_run_command',
    { command: 'bun run scripts:run typecheck:node' },
    createCommandResult('bun run scripts:run typecheck:node')
  )
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(
    tracker.getRedundantToolCallMessage?.('ws_run_command', {
      command: 'bun run scripts:run typecheck:node',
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
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  const reminder = consumeFinishingReminder(tracker) ?? ''

  // 新架构：reminder 文案按工具类别描述，示例工具名由 ToolCategoryToolNames 派生。
  // 不再硬编码特定工具名；工具改名/搬家时文案自动跟着变。
  assert.match(reminder, /不要因为这条提醒立刻运行 typecheck\/test\/lint\/build/)
  assert.match(reminder, /工作区检索类工具/)
  assert.match(reminder, /工作区编辑类工具/)
  assert.match(reminder, /工作区执行类工具/)
  assert.match(reminder, /验证只放在最终收尾阶段运行一次/)
})

test('CodingSessionTracker suppresses coding reminders at low run strategy', () => {
  const tracker = new CodingSessionTracker(
    ['workspace-edit', 'workspace-inspect', 'workspace-execute'],
    [],
    [],
    [],
    { thinkingDepth: 'fast' }
  )
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(consumeFinishingReminder(tracker), null)
})

test('CodingSessionTracker does not emit memory finishing reminders', () => {
  const tracker = new CodingSessionTracker(['general', 'memory'], [], [], [], {
    memoryAutonomyEnabled: true,
  })

  assert.equal(consumeFinishingReminder(tracker), null)
})

test('CodingSessionTracker keeps memory finishing outside runtime reminder history', () => {
  const tracker = new CodingSessionTracker(
    ['general', 'memory', 'workspace-edit', 'workspace-inspect', 'workspace-execute'],
    [],
    [],
    [],
    {
      memoryAutonomyEnabled: true,
    }
  )

  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordToolResult('ws_read', {
    path: 'src/main.ts',
    content: 'console.log("ok")',
    revision: 'rev-1',
  })
  tracker.recordToolResult('ws_run_command', createCommandResult('bun run scripts:run typecheck:node'))

  assert.equal(consumeFinishingReminder(tracker), null)
})

test('CodingSessionTracker keeps memory autonomy at low run strategy', () => {
  const tracker = new CodingSessionTracker(['general', 'memory'], [], [], [], {
    memoryAutonomyEnabled: true,
    thinkingDepth: 'fast',
  })

  assert.equal(tracker.buildReminderInput().memoryAutonomyEnabled, true)
})

test('CodingSessionTracker includes memory autonomy in reminder input at low run strategy', () => {
  const tracker = new CodingSessionTracker(['general', 'memory'], [], [], [], {
    memoryAutonomyEnabled: true,
    thinkingDepth: 'fast',
  })

  assert.equal(tracker.buildReminderInput().memoryAutonomyEnabled, true)
})

test('CodingSessionTracker allows runtime memory enablement at low run strategy', () => {
  const tracker = new CodingSessionTracker(['general'], [], [], [], {
    memoryAutonomyEnabled: true,
    thinkingDepth: 'fast',
  })

  assert.deepEqual(tracker.enableToolCategories(['memory'], 'test'), ['general', 'memory'])
})

test('CodingSessionTracker skips memory finishing reminder when autonomy is disabled', () => {
  const tracker = new CodingSessionTracker(['general', 'memory'])

  assert.equal(consumeFinishingReminder(tracker), null)
})

test('CodingSessionTracker post-edit reminder is one per edit version', () => {
  const tracker = new CodingSessionTracker([
    'workspace-edit',
    'workspace-inspect',
    'workspace-execute',
  ])
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.ok(consumeFinishingReminder(tracker))
  // 第二次消费同一个版本应为空（声明式 scope: per-edit-version）。
  assert.equal(consumeFinishingReminder(tracker), null)

  // 新一批编辑事务进入后，调度器允许同一 producer 再次触发。
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test-2',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  assert.ok(consumeFinishingReminder(tracker))
})

test('CodingSessionTracker failed-verification reminder is delivered once per edit version', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordVerificationFailure('bun test', 'failed', ['expected true to be false'])

  const reminder = consumeVerificationFailedReminder(tracker) ?? ''
  assert.match(reminder, /最近一次验证没有通过/)
  assert.match(reminder, /bun test/)
  assert.match(reminder, /expected true to be false/)
  // 同一批改动不再二次提醒。
  assert.equal(consumeVerificationFailedReminder(tracker), null)
})

test('CodingSessionTracker suppresses failed-verification reminders at low run strategy', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'], [], [], [], {
    thinkingDepth: 'fast',
  })
  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })
  tracker.recordVerificationFailure('bun test', 'failed', ['expected true to be false'])

  assert.equal(consumeVerificationFailedReminder(tracker), null)
})

test('CodingSessionTracker tracks final verification reminders separately from post-edit reminders', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('ws_apply_edit', {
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

  tracker.recordToolResult('ws_apply_edit', {
    status: 'applied',
    transactionId: 'tx-test',
    changedFiles: ['src/main.ts'],
    oldRevisions: {},
    newRevisions: {},
  })

  assert.equal(tracker.getSnapshot().verificationReminderIssuedForCurrentEdits, false)
})

test('CodingSessionTracker records workspace read revisions and apply newRevisions for history hints', () => {
  const tracker = new CodingSessionTracker(['general'])

  tracker.recordToolResult('ws_read', {
    snapshot: { path: 'a.ts', revision: 'r1' },
  })

  assert.deepEqual(tracker.getWorkspaceRevisionHints(), { 'a.ts': 'r1' })

  tracker.recordToolResult('ws_apply_edit', {
    newRevisions: { 'a.ts': 'r2' },
    changedFiles: ['a.ts'],
  })

  assert.deepEqual(tracker.getWorkspaceRevisionHints(), { 'a.ts': 'r2' })

  tracker.recordToolResult('ws_apply_edit', {
    newRevisions: { 'a.ts': 'deleted' },
    changedFiles: ['a.ts'],
  })

  assert.deepEqual(tracker.getWorkspaceRevisionHints(), {})
})

test('CodingSessionTracker clears external filesystem touches after successful workspace reads', () => {
  const tracker = new CodingSessionTracker(['general'])

  tracker.notifyExternalFilesystemTouches(['a.ts'])
  assert.deepEqual([...tracker.getWorkspaceExternallyTouchedPaths()], ['a.ts'])

  tracker.recordToolResult('ws_read', {
    snapshot: { path: 'a.ts', revision: 'r1' },
  })

  assert.deepEqual([...tracker.getWorkspaceExternallyTouchedPaths()], [])
})

test('CodingSessionTracker treats external filesystem touches as unverified workspace changes', () => {
  const tracker = new CodingSessionTracker(['workspace-inspect', 'workspace-execute'])

  tracker.notifyExternalFilesystemTouches(['src/main.ts'])

  const snapshot = tracker.getSnapshot()
  assert.deepEqual(snapshot.modifiedPaths, ['src/main.ts'])
  assert.equal(snapshot.hasWorkspaceEdits, true)
  assert.equal(snapshot.needsChangeInspection, true)
  assert.equal(snapshot.needsVerificationCommand, true)
})

test('CodingSessionTracker reports each tool-space page-in eviction once until it recovers', () => {
  const tracker = new CodingSessionTracker(['general'])

  // 首次缺页：上报。
  assert.deepEqual(tracker.collectNewlyEvictedPagedInTools(['big_tool']), ['big_tool'])
  // 仍然换出：不重复上报，避免刷屏。
  assert.deepEqual(tracker.collectNewlyEvictedPagedInTools(['big_tool']), [])
  // 工具回流（不再换出）后清除记录。
  assert.deepEqual(tracker.collectNewlyEvictedPagedInTools([]), [])
  // 再次被换出：重新上报。
  assert.deepEqual(tracker.collectNewlyEvictedPagedInTools(['big_tool']), ['big_tool'])

  // page-out 同样清除上报记录，使其将来再被换出时能重新上报。
  tracker.disableToolNames(['big_tool'])
  assert.deepEqual(tracker.collectNewlyEvictedPagedInTools(['big_tool']), ['big_tool'])
})

test('CodingSessionTracker expires unused exact tool leases after their turn ttl', () => {
  const tracker = new CodingSessionTracker(['general'], [], [], [], {
    toolNameLeaseTurns: 2,
  } as any)

  tracker.pruneExpiredToolNameLeases(10)
  tracker.enableToolNames(['large_schema_tool'])

  assert.deepEqual(tracker.getBudgetOverrideToolNames(), ['large_schema_tool'])
  assert.deepEqual(tracker.pruneExpiredToolNameLeases(11), [])
  assert.deepEqual(tracker.getBudgetOverrideToolNames(), ['large_schema_tool'])

  assert.deepEqual(tracker.pruneExpiredToolNameLeases(12), ['large_schema_tool'])
  assert.deepEqual(tracker.getBudgetOverrideToolNames(), [])
})

test('CodingSessionTracker keeps default exact tool leases as an additive working set', () => {
  const tracker = new CodingSessionTracker(['general'])

  tracker.pruneExpiredToolNameLeases(1)
  tracker.enableToolNames(['large_schema_tool'])

  assert.deepEqual(tracker.pruneExpiredToolNameLeases(5), [])
  assert.deepEqual(tracker.getBudgetOverrideToolNames(), ['large_schema_tool'])
})

test('CodingSessionTracker refreshes exact tool leases when the tool is used', () => {
  const tracker = new CodingSessionTracker(['general'], [], [], [], {
    toolNameLeaseTurns: 2,
  } as any)

  tracker.pruneExpiredToolNameLeases(1)
  tracker.enableToolNames(['large_schema_tool'])
  tracker.pruneExpiredToolNameLeases(2)
  tracker.recordToolResult('large_schema_tool', { ok: true })

  assert.deepEqual(tracker.pruneExpiredToolNameLeases(3), [])
  assert.deepEqual(tracker.getBudgetOverrideToolNames(), ['large_schema_tool'])
  assert.deepEqual(tracker.pruneExpiredToolNameLeases(4), ['large_schema_tool'])
  assert.deepEqual(tracker.getBudgetOverrideToolNames(), [])
})

test('CodingSessionTracker expires unused dynamic category leases after their turn ttl', () => {
  const tracker = new CodingSessionTracker(['general'], [], [], [], {
    toolCategoryToolNames: {
      'workspace-edit': ['ws_edit'],
    },
    toolNameLeaseTurns: 2,
  } as any)

  tracker.pruneExpiredToolNameLeases(10)
  tracker.enableToolCategories(['workspace-edit'], 'tool allocator lease')

  assert.deepEqual(tracker.getBudgetOverrideToolCategories(), ['workspace-edit'])
  assert.deepEqual(tracker.pruneExpiredToolCategoryLeases(11), [])
  assert.deepEqual(tracker.getBudgetOverrideToolCategories(), ['workspace-edit'])

  assert.deepEqual(tracker.pruneExpiredToolCategoryLeases(12), ['workspace-edit'])
  assert.deepEqual(tracker.getBudgetOverrideToolCategories(), [])
  assert.equal(tracker.hasToolCategoryAccess('workspace-edit'), false)
})

test('CodingSessionTracker keeps run-profile category grants out of dynamic lease expiry', () => {
  const tracker = new CodingSessionTracker(['general'], [], [], [], {
    toolNameLeaseTurns: 2,
  } as any)

  tracker.pruneExpiredToolNameLeases(1)
  tracker.enableToolCategories(['web'], 'run profile expanded')

  assert.deepEqual(tracker.pruneExpiredToolCategoryLeases(10), [])
  assert.ok(tracker.getEnabledToolCategories().includes('web'))
})

test('CodingSessionTracker lowers tool schema budget scale after repeated planning drops', () => {
  const tracker = new CodingSessionTracker(['general'])

  assert.equal(tracker.getToolSchemaBudgetScale(), 1)

  tracker.recordTurnPlanningTelemetry(createTurnPlanningTelemetry({ turn: 1, droppedToolCount: 3 }))

  assert.equal(tracker.getToolSchemaBudgetScale(), 1)

  tracker.recordTurnPlanningTelemetry(createTurnPlanningTelemetry({ turn: 2, droppedToolCount: 2 }))

  assert.equal(tracker.getToolSchemaBudgetScale(), 0.85)

  tracker.recordTurnPlanningTelemetry(
    createTurnPlanningTelemetry({
      turn: 3,
      cacheHit: true,
      droppedToolCount: 0,
      estimatedToolSchemaChars: 100,
    })
  )

  assert.equal(tracker.getToolSchemaBudgetScale(), 1)
})

test('CodingSessionTracker records tool layer telemetry counters', () => {
  const tracker = new CodingSessionTracker(['general'])

  tracker.recordToolCallResult?.(
    'tool_replace',
    { pageIn: ['workspace-inspect'], reason: 'Need workspace tools' },
    { ok: true }
  )
  tracker.recordToolCallResult?.(
    'tool_map',
    { op: 'find', query: 'workspace read', kind: 'tool', limit: 12 },
    { pages: [] }
  )

  assert.match(
    tracker.getRedundantToolCallMessage?.(
      'tool_map',
      { op: 'find', query: 'workspace read', kind: 'tool', limit: 12 }
    ) ?? '',
    /重复工具空间操作/
  )
  tracker.recordInvisibleToolCall?.('missing_tool')
  tracker.recordConfirmationCard?.()
  tracker.recordConfirmationCard?.()

  assert.deepEqual(tracker.getToolLayerTelemetryMetrics?.(4), {
    enableToolsPerSession: 1,
    dedupeHitCount: 1,
    invisibleToolCallCount: 1,
    confirmCardsPerSession: 2,
    toolsBlockCacheInvalidationRate: null,
    turnsPerCompletedTask: 4,
  })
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
    aborted: false,
    truncated: false,
    success: true,
    verification: {
      kind: 'typecheck',
      status: 'passed',
      issues: [],
    },
  }
}

function createTurnPlanningTelemetry(overrides: Record<string, unknown> = {}): any {
  return {
    turn: 1,
    runProfile: 'balanced',
    cacheHit: false,
    signature: 'test-signature',
    durationMs: 10,
    categoryListCalls: 1,
    schemaEstimateCalls: 1,
    runtimeToolCategoryCount: 1,
    allocatorCatalogCategoryCount: 1,
    visibleEnabledCategoryCount: 1,
    toolSchemaCandidateCount: 8,
    estimatedToolSchemaChars: 120_000,
    toolSchemaBudgetScale: 1,
    residentToolCount: 4,
    droppedToolCount: 0,
    expiredToolNameLeases: [],
    categorySummary: [],
    ...overrides,
  }
}
