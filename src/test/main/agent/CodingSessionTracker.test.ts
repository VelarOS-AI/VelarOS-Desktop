import assert from 'node:assert/strict'
import test from 'node:test'
import type { CodingSessionSnapshot } from '../../../main/tools/ToolTypes'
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
