import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { invokeModCapability } from '../../../../../src/main/kernel/ModCapabilityBroker'

function createPorts(ownerModId = 'velaros.owner') {
  const audits: unknown[] = []
  return {
    audits,
    ports: {
      resolveCapability: () => ({
        getOperationMetadata: (operation: string) =>
          operation === 'read' ? { permissions: [] } : undefined,
        invoke: async () => ({ value: 'ok' }),
      }),
      requestPermission: async () => ({ status: 'granted' as const }),
      resolveOrigin: async () => ({
        active: true,
        trust: 'bundled-official',
        declaredPermissions: [],
      }),
      resolveContributedPublicOperation: (capabilityId: string, operation: string) =>
        capabilityId === 'velaros.owner.store' && operation === 'read' ? { ownerModId } : null,
      audit: (entry: unknown) => audits.push(entry),
    },
  }
}

void describe('Mod capability broker owner-bound renderer operations', () => {
  void test('allows the owning active Mod through the normal metadata and audit chain', async () => {
    const { audits, ports } = createPorts()
    const result = await invokeModCapability(
      {
        modId: 'velaros.owner',
        contributionId: 'mod-page:velaros.owner:home',
        capabilityId: 'velaros.owner.store',
        operation: 'read',
      },
      ports
    )

    assert.deepEqual(result, { status: 'ok', result: { value: 'ok' } })
    assert.equal(audits.length, 1)
  })

  void test('does not expose one Mod private renderer operation to another Mod', async () => {
    const { ports } = createPorts()
    const result = await invokeModCapability(
      {
        modId: 'velaros.other',
        contributionId: 'mod-page:velaros.other:home',
        capabilityId: 'velaros.owner.store',
        operation: 'read',
      },
      ports
    )

    assert.equal(result.status, 'unavailable')
  })
})
