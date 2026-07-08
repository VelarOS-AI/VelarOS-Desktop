import { expect, test } from 'bun:test'

import type { ActiveContextArtifact } from '@velaros/core/types'

import {
  buildGoalDockViewModel,
  findCurrentGoalArtifact,
  goalLifecycleToUpsertInput,
} from '@velaros/core/utils/goalLifecycle'

function goalArtifact(
  overrides: Partial<ActiveContextArtifact> & {
    metadata?: Record<string, unknown>
  } = {}
): ActiveContextArtifact {
  return {
    id: 'active-goal',
    kind: 'requirement',
    scope: 'session',
    status: 'active',
    sessionId: 'session-1',
    title: '当前目标',
    content: 'Ship goal mode controls',
    metadata: {
      goal: true,
      goalStatus: 'active',
      blockedAuditTurns: 1,
      createdAt: 1,
      ...overrides.metadata,
    },
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  }
}

test('findCurrentGoalArtifact prefers active goals and ignores removed goals', () => {
  const terminal = goalArtifact({
    id: 'old-goal',
    status: 'completed',
    metadata: { goal: true, goalStatus: 'blocked' },
    updatedAt: 10,
  })
  const removed = goalArtifact({
    id: 'removed-goal',
    status: 'archived',
    metadata: { goal: true, goalStatus: 'removed' },
    updatedAt: 20,
  })
  const active = goalArtifact({
    id: 'active-goal',
    metadata: { goal: true, goalStatus: 'active' },
    updatedAt: 5,
  })

  expect(findCurrentGoalArtifact([terminal, removed, active])?.id).toBe('active-goal')
  expect(findCurrentGoalArtifact([removed])).toBeNull()
})

test('goalLifecycleToUpsertInput blocks, pauses, resumes, completes, and removes the same goal artifact', () => {
  const source = goalArtifact()

  expect(goalLifecycleToUpsertInput(source, 'block', 100)).toMatchObject({
    id: 'active-goal',
    status: 'completed',
    metadata: {
      goalStatus: 'blocked',
      terminalAt: 100,
    },
  })
  expect(goalLifecycleToUpsertInput(source, 'pause', 101)).toMatchObject({
    id: 'active-goal',
    status: 'active',
    metadata: {
      goalStatus: 'paused',
      pausedAt: 101,
    },
  })
  expect(
    goalLifecycleToUpsertInput(
      goalArtifact({ metadata: { goal: true, goalStatus: 'paused' } }),
      'resume',
      102
    )
  ).toMatchObject({
    id: 'active-goal',
    status: 'active',
    metadata: {
      goalStatus: 'active',
      resumedAt: 102,
      terminalAt: null,
    },
  })
  expect(goalLifecycleToUpsertInput(source, 'complete', 103)).toMatchObject({
    status: 'completed',
    metadata: {
      goalStatus: 'complete',
      terminalAt: 103,
    },
  })
  expect(goalLifecycleToUpsertInput(source, 'cancel', 104)).toMatchObject({
    status: 'completed',
    metadata: {
      goalStatus: 'cancelled',
      terminalAt: 104,
      cancelledAt: 104,
    },
  })
  expect(goalLifecycleToUpsertInput(source, 'remove', 105)).toMatchObject({
    status: 'archived',
    metadata: {
      goalStatus: 'removed',
      terminalAt: 105,
      removedAt: 105,
    },
  })
})

test('buildGoalDockViewModel exposes non-terminal dock states with two actions', () => {
  expect(buildGoalDockViewModel(goalArtifact())).toMatchObject({
    status: 'active',
    tone: 'active',
    primaryAction: 'pause',
    actions: ['pause', 'remove'],
  })

  expect(
    buildGoalDockViewModel(
      goalArtifact({ status: 'completed', metadata: { goal: true, goalStatus: 'blocked' } })
    )
  ).toMatchObject({
    status: 'blocked',
    tone: 'blocked',
    primaryAction: 'continue',
    actions: ['continue', 'remove'],
  })

  expect(
    buildGoalDockViewModel(goalArtifact({ metadata: { goal: true, goalStatus: 'paused' } }))
  ).toMatchObject({
    status: 'paused',
    tone: 'paused',
    primaryAction: 'continue',
    actions: ['continue', 'remove'],
  })
})

test('buildGoalDockViewModel hides terminal goals from the dock', () => {
  expect(
    buildGoalDockViewModel(
      goalArtifact({ status: 'completed', metadata: { goal: true, goalStatus: 'complete' } })
    )
  ).toBeNull()
  expect(
    buildGoalDockViewModel(
      goalArtifact({ status: 'completed', metadata: { goal: true, goalStatus: 'cancelled' } })
    )
  ).toBeNull()
  expect(
    buildGoalDockViewModel(
      goalArtifact({ status: 'archived', metadata: { goal: true, goalStatus: 'removed' } })
    )
  ).toBeNull()
})
