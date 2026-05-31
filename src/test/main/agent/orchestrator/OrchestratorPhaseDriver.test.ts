/**
 * @test-meta
 * title: 编排器阶段驱动
 * summary: 主进程 · 智能体编排：编排器阶段驱动的阶段驱动、回放与审计。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

test('OrchestratorPhaseDriver advances legal single-work-unit phase transitions', async () => {
  const { OrchestratorPhaseDriver } =
    await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } =
    await import('@velaros/agent-runtime')

  const runtime = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Discovery',
    phaseRunId: 'phase-discovery',
    workUnitId: 'work-1',
  })
  const driver = new OrchestratorPhaseDriver(runtime)

  driver.advance('Replay', 'phase-replay', 'replay evidence')
  driver.advance('Mutate', 'phase-mutate', 'apply mutation plan')
  driver.advance('Verify', 'phase-verify', 'run verification')
  driver.advance('Synthesis', 'phase-synthesis', 'summarize result')

  const snapshot = runtime.getSnapshot()
  assert.equal(snapshot.phase, 'Synthesis')
  assert.equal(snapshot.phaseRunId, 'phase-synthesis')
  assert.equal(snapshot.workUnitId, 'work-1')
  assert.equal(snapshot.lastStablePhase, 'Verify')
})

test('OrchestratorPhaseDriver rejects illegal phase jumps and supports reset', async () => {
  const { OrchestratorPhaseDriver } =
    await import('@velaros/agent-runtime')
  const { OrchestratorRuntimeState } =
    await import('@velaros/agent-runtime')

  const runtime = new OrchestratorRuntimeState({
    mode: 'on',
    phase: 'Discovery',
    phaseRunId: 'phase-discovery',
  })
  const driver = new OrchestratorPhaseDriver(runtime)

  assert.throws(
    () => driver.advance('Mutate', 'phase-mutate', 'skip replay'),
    /Illegal orchestrator phase transition/
  )
  driver.resetToDiscovery('phase-reset', 'user changed task')

  const snapshot = runtime.getSnapshot()
  assert.equal(snapshot.phase, 'Discovery')
  assert.equal(snapshot.phaseRunId, 'phase-reset')
})
