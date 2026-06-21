/**
 * @test-meta
 * title: Crew debug scope selection store
 * summary: Renderer · Crew Debug：验证侧边栏选择的 crew scope 可被 debug pane 订阅并跨挂载保留。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getSelectedWorkspaceCrewDebugScope,
  selectWorkspaceCrewDebugScopeForSession,
  subscribeWorkspaceCrewDebugScopeSelection,
} from '../../../../renderer/src/features/chat/crew-debug/crewDebugSelectionStore'

test('workspace crew debug scope selection persists by session and notifies subscribers', () => {
  const observed: unknown[] = []
  const unsubscribe = subscribeWorkspaceCrewDebugScopeSelection((selection) => {
    observed.push(selection)
  })

  selectWorkspaceCrewDebugScopeForSession('session-a', {
    kind: 'instance',
    instanceId: 'instance-a',
  })
  selectWorkspaceCrewDebugScopeForSession('session-b', {
    kind: 'run',
    runId: 'run-b',
  })
  unsubscribe()
  selectWorkspaceCrewDebugScopeForSession('session-a', {
    kind: 'crew',
  })

  assert.deepEqual(getSelectedWorkspaceCrewDebugScope('session-a'), { kind: 'crew' })
  assert.deepEqual(getSelectedWorkspaceCrewDebugScope('session-b'), {
    kind: 'run',
    runId: 'run-b',
  })
  assert.deepEqual(observed, [
    {
      sessionId: 'session-a',
      scope: { kind: 'instance', instanceId: 'instance-a' },
    },
    {
      sessionId: 'session-b',
      scope: { kind: 'run', runId: 'run-b' },
    },
  ])
})
