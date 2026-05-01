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

  tracker.enablePromptFeatures?.(['browser', 'office-document'])

  const enabledFeatures = tracker.getEnabledPromptFeatures?.() ?? []
  assert.deepEqual([...enabledFeatures].sort(), [
    'browser',
    'office-document',
    'widget',
  ])
})

test('CodingSessionTracker suppresses repeated passed verification commands for the same edits', () => {
  const tracker = new CodingSessionTracker(['workspace-edit', 'workspace-execute'])
  tracker.recordToolResult('write_file', { path: 'src/main.ts' })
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
  tracker.recordToolResult('write_file', { path: 'src/main.ts' })
  tracker.recordToolResult('run_command', createCommandResult('bun run typecheck:node'))
  tracker.recordToolCallResult?.(
    'run_command',
    { command: 'bun run typecheck:node' },
    createCommandResult('bun run typecheck:node')
  )
  tracker.recordToolResult('write_file', { path: 'src/main.ts' })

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
  tracker.recordToolResult('write_file', { path: 'src/main.ts' })

  const reminder = tracker.consumePostEditReminderMessage() ?? ''

  assert.match(reminder, /不要因为这条提醒立刻运行 typecheck\/test\/lint\/build/)
  assert.match(reminder, /read_files/)
  assert.match(reminder, /edit_file/)
  assert.match(reminder, /验证只放在最终收尾阶段运行一次/)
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
