/**
 * @test-meta
 * title: 分支控制纯函数
 * summary: 渲染层 · 组件：验证分支时间线派生顺序与不可变输入约束。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  canMutateSessionBranches,
  mapBranchTimelineLatestFirst,
  resolveHistoryCheckpointTravelOptions,
  resolveHistoryControlCapabilities,
  resolveHistoryMessageRewindFileEffects,
  shouldShowBranchControl,
} from '../../../renderer/src/utils/chat/chatBranchControl.utils'

test('branch timeline maps checkpoints latest-first without mutating source order', () => {
  const checkpoints = [{ id: 'old' }, { id: 'middle' }, { id: 'latest' }]
  const sourceIndexes: number[] = []

  const ordered = mapBranchTimelineLatestFirst(checkpoints, (checkpoint, sourceIndex) => {
    sourceIndexes.push(sourceIndex)
    return checkpoint.id
  })

  assert.deepEqual(ordered, ['latest', 'middle', 'old'])
  assert.deepEqual(sourceIndexes, [2, 1, 0])
  assert.deepEqual(
    checkpoints.map((checkpoint) => checkpoint.id),
    ['old', 'middle', 'latest']
  )
})

test('history control keeps the session branch tree available across spaces', () => {
  const branchySession = {
    checkpoints: { checkpoints: [{ id: 'checkpoint-1' }] },
    branches: [{ id: 'main' }, { id: 'branch-1' }],
    workspaceSourceRoot: '/repo',
  }

  assert.deepEqual(
    resolveHistoryControlCapabilities({ ...branchySession, space: WorkspaceSpaceKind.System }),
    {
      showControl: true,
      showBranchTree: true,
      showTimeline: true,
      restoreWorkspaceFiles: false,
    }
  )
  assert.deepEqual(
    resolveHistoryControlCapabilities({ ...branchySession, space: WorkspaceSpaceKind.Project }),
    {
      showControl: true,
      showBranchTree: true,
      showTimeline: true,
      restoreWorkspaceFiles: false,
    }
  )
  assert.deepEqual(
    resolveHistoryControlCapabilities({ ...branchySession, space: WorkspaceSpaceKind.Browser }),
    {
      showControl: true,
      showBranchTree: true,
      showTimeline: true,
      restoreWorkspaceFiles: false,
    }
  )
  assert.deepEqual(
    resolveHistoryControlCapabilities({
      checkpoints: { checkpoints: [] },
      branches: [{ id: 'main' }],
      workspaceSourceRoot: '/repo',
      space: WorkspaceSpaceKind.Project,
    }),
    {
      showControl: true,
      showBranchTree: true,
      showTimeline: true,
      restoreWorkspaceFiles: false,
    }
  )
})

test('checkpoint travel file restore policy is derived from session space', () => {
  const baseSession = {
    checkpoints: { checkpoints: [{ id: 'checkpoint-1' }] },
    branches: [{ id: 'main' }],
    workspaceSourceRoot: '/repo',
  }

  assert.deepEqual(
    resolveHistoryCheckpointTravelOptions({
      ...baseSession,
      space: WorkspaceSpaceKind.Project,
    }),
    { restoreFiles: false }
  )
  assert.deepEqual(
    resolveHistoryCheckpointTravelOptions(
      {
        ...baseSession,
        space: WorkspaceSpaceKind.Project,
      },
      { restoreFiles: true }
    ),
    { restoreFiles: true }
  )
  assert.deepEqual(
    resolveHistoryCheckpointTravelOptions(
      {
        ...baseSession,
        space: WorkspaceSpaceKind.Browser,
      },
      { restoreFiles: true }
    ),
    { restoreFiles: false }
  )
  assert.deepEqual(
    resolveHistoryCheckpointTravelOptions(
      {
        ...baseSession,
        space: WorkspaceSpaceKind.System,
      },
      { restoreFiles: true }
    ),
    { restoreFiles: true }
  )
  assert.deepEqual(
    resolveHistoryCheckpointTravelOptions({
      ...baseSession,
      space: WorkspaceSpaceKind.System,
    }),
    { restoreFiles: false }
  )
})

test('session branch mutations are available across spaces', () => {
  assert.equal(canMutateSessionBranches({ space: WorkspaceSpaceKind.System }), true)
  assert.equal(canMutateSessionBranches({ space: WorkspaceSpaceKind.Project }), true)
  assert.equal(canMutateSessionBranches({ space: WorkspaceSpaceKind.Browser }), true)
  assert.equal(canMutateSessionBranches({}), true)
})

test('message rewind file effects follow the session space', () => {
  assert.deepEqual(
    resolveHistoryMessageRewindFileEffects(
      { space: WorkspaceSpaceKind.Project },
      { hasWorkspaceCheckpoint: true }
    ),
    { restoreCheckpoint: false, rollbackFileChanges: false }
  )
  assert.deepEqual(
    resolveHistoryMessageRewindFileEffects(
      { space: WorkspaceSpaceKind.Project },
      { hasWorkspaceCheckpoint: true },
      { restoreFiles: true }
    ),
    { restoreCheckpoint: true, rollbackFileChanges: false }
  )
  assert.deepEqual(
    resolveHistoryMessageRewindFileEffects(
      { space: WorkspaceSpaceKind.Project },
      { hasWorkspaceCheckpoint: false }
    ),
    { restoreCheckpoint: false, rollbackFileChanges: false }
  )
  assert.deepEqual(
    resolveHistoryMessageRewindFileEffects(
      { space: WorkspaceSpaceKind.Project },
      { hasWorkspaceCheckpoint: false },
      { restoreFiles: true }
    ),
    { restoreCheckpoint: false, rollbackFileChanges: true }
  )
  assert.deepEqual(
    resolveHistoryMessageRewindFileEffects(
      { space: WorkspaceSpaceKind.Browser },
      { hasWorkspaceCheckpoint: true },
      { restoreFiles: true }
    ),
    { restoreCheckpoint: false, rollbackFileChanges: false }
  )
  assert.deepEqual(
    resolveHistoryMessageRewindFileEffects(
      { space: WorkspaceSpaceKind.System },
      { hasWorkspaceCheckpoint: true },
      { restoreFiles: true }
    ),
    { restoreCheckpoint: false, rollbackFileChanges: false }
  )
})

test('legacy branch visibility helper follows the space-aware history control gate', () => {
  assert.equal(
    shouldShowBranchControl({
      space: WorkspaceSpaceKind.Project,
      checkpoints: { checkpoints: [] },
      branches: [{ id: 'main' }, { id: 'branch-1' }],
      workspaceSourceRoot: '/repo',
    }),
    true
  )
  assert.equal(
    shouldShowBranchControl({
      space: WorkspaceSpaceKind.Project,
      checkpoints: { checkpoints: [{ id: 'checkpoint-1' }] },
      branches: [{ id: 'main' }, { id: 'branch-1' }],
      workspaceSourceRoot: '/repo',
    }),
    true
  )
  assert.equal(
    shouldShowBranchControl({
      space: WorkspaceSpaceKind.System,
      checkpoints: { checkpoints: [] },
      branches: [{ id: 'main' }, { id: 'branch-1' }],
      workspaceSourceRoot: '/repo',
    }),
    true
  )
})
