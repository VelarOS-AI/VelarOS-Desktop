import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import {
  WorkspaceEnvelopeStatus,
  WorkspaceInstanceStatus,
} from '../../../../../apps/desktop/src/main/workspace/crew/WorkspaceCrewContracts'
import { WorkspaceEnvelopeLedger } from '../../../../../apps/desktop/src/main/workspace/crew/WorkspaceCrewEnvelopeLedger'
import { WorkspaceInstanceRegistry } from '../../../../../apps/desktop/src/main/workspace/crew/WorkspaceCrewInstanceRegistry'

void describe('Desktop-owned Workspace Crew state', () => {
  void test('keeps product session state local while accepting and resolving envelopes', () => {
    let now = 1_000
    const registry = new WorkspaceInstanceRegistry({ now: () => now++ })
    registry.registerInstance({
      instanceId: 'principal',
      parentCrewSessionId: 'crew-1',
      laneSourceSessionId: 'lane-principal',
      label: '主代理',
      spaceKind: WorkspaceSpaceKind.System,
      root: null,
      runKind: 'principal',
    })
    registry.registerInstance({
      instanceId: 'project',
      parentCrewSessionId: 'crew-1',
      laneSourceSessionId: 'lane-project',
      label: '项目代理',
      spaceKind: WorkspaceSpaceKind.Project,
      root: '/repo',
    })

    const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => now++ })
    const envelope = {
      envelopeId: 'envelope-1',
      fromInstanceId: 'principal',
      toInstanceId: 'project',
      verb: 'delegate' as const,
      priority: 'normal' as const,
      correlationId: 'correlation-1',
      causationChain: ['principal'],
      prompt: '检查项目',
      contextRefs: [],
      constraints: {
        readonly: true,
        deadlineMs: 1_000,
        idempotencyKey: 'check-project',
      },
    }

    assert.equal(ledger.submit(envelope).kind, 'accepted')
    assert.equal(ledger.markEnvelopeRunning(envelope.envelopeId)?.status, 'running')
    assert.equal(registry.getInstance('project')?.status, WorkspaceInstanceStatus.Running)

    ledger.resolveEnvelope(envelope.envelopeId, {
      envelopeId: envelope.envelopeId,
      correlationId: envelope.correlationId,
      status: WorkspaceEnvelopeStatus.Completed,
      summary: '完成',
      artifacts: [],
    })

    assert.equal(registry.getInstance('project')?.status, WorkspaceInstanceStatus.Idle)
    assert.equal(ledger.buildPresenceSnapshot('crew-1').instances.length, 2)
  })

  void test('deduplicates envelopes and redacts transcript-like debug payloads', () => {
    const registry = new WorkspaceInstanceRegistry({ now: () => 1_000 })
    for (const [instanceId, laneSourceSessionId] of [
      ['principal', 'lane-principal'],
      ['project', 'lane-project'],
    ] as const) {
      registry.registerInstance({
        instanceId,
        parentCrewSessionId: 'crew-1',
        laneSourceSessionId,
        label: instanceId,
        spaceKind:
          instanceId === 'principal' ? WorkspaceSpaceKind.System : WorkspaceSpaceKind.Project,
        root: instanceId === 'project' ? '/repo' : null,
      })
    }
    const ledger = new WorkspaceEnvelopeLedger({ registry, now: () => 1_000 })
    const baseEnvelope = {
      fromInstanceId: 'principal',
      toInstanceId: 'project',
      verb: 'query' as const,
      priority: 'normal' as const,
      correlationId: 'correlation-1',
      causationChain: ['principal'],
      prompt: '读取状态',
      contextRefs: [],
      constraints: {
        readonly: true,
        deadlineMs: 1_000,
        idempotencyKey: 'same-query',
      },
    }

    assert.equal(ledger.submit({ ...baseEnvelope, envelopeId: 'envelope-1' }).kind, 'accepted')
    const duplicate = ledger.submit({
      ...baseEnvelope,
      envelopeId: 'envelope-2',
    })
    assert.equal(duplicate.kind, 'duplicate')
    if (duplicate.kind === 'duplicate') {
      assert.equal(duplicate.existingEnvelopeId, 'envelope-1')
    }

    ledger.recordDebugEvent({
      parentCrewSessionId: 'crew-1',
      instanceId: 'project',
      laneSourceSessionId: 'lane-project',
      runId: null,
      envelopeId: null,
      correlationId: null,
      causationChain: [],
      kind: 'test',
      payload: { messages: ['secret'], safe: 'visible' },
    })
    const snapshot = ledger.buildDebugSnapshot('crew-1')
    const testEvent = snapshot.events.find((event) => event.kind === 'test')
    assert.deepEqual(testEvent?.payload, {
      messages: '[REDACTED_CREW_DEBUG_PAYLOAD]',
      safe: 'visible',
    })
  })
})
