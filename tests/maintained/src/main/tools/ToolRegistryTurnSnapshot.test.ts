import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { z } from 'zod'

import type { ToolProvider } from '../../../../../apps/desktop/src/main/tools/Provider'
import { ToolRegistry } from '../../../../../apps/desktop/src/main/tools/ToolRegistry'
import type { VelaTool } from '../../../../../apps/desktop/src/main/tools/ToolTypes'

function createTool(version: string, name = 'fixture_tool'): VelaTool {
  return {
    name,
    description: `fixture ${version}`,
    schema: z.object({}),
    permissions: [],
    execute: async () => version,
  } as VelaTool
}

void describe('ToolRegistry turn capability snapshot', () => {
  void test('keeps descriptors and implementation identity frozen while validating the live source', () => {
    const registry = new ToolRegistry()
    const oldTool = createTool('old')
    const newTool = createTool('new')
    registry.register('fixture_tool', oldTool, 'general')
    const oldSignature = registry.getRegistrationSignature('fixture_tool')
    const snapshot = registry.captureTurnCapabilitySnapshot()
    const snapshotRevision = snapshot.getCapabilityRevision()

    registry.register('fixture_tool', newTool, 'general', undefined, { override: true })
    registry.register('next_turn_only', createTool('next', 'next_turn_only'), 'general')

    assert.equal(snapshot.get('fixture_tool'), oldTool)
    assert.equal(snapshot.getRegistrationSignature('fixture_tool'), oldSignature)
    assert.equal(
      snapshot.getCurrentRegistrationSignature('fixture_tool'),
      registry.getRegistrationSignature('fixture_tool')
    )
    assert.notEqual(
      snapshot.getCurrentRegistrationSignature('fixture_tool'),
      snapshot.getRegistrationSignature('fixture_tool')
    )
    assert.equal(snapshot.get('next_turn_only'), undefined)
    assert.equal(snapshot.names.includes('next_turn_only'), false)
    assert.equal(snapshot.getCapabilityRevision(), snapshotRevision)
    assert.notEqual(registry.getCapabilityRevision(), snapshotRevision)
    assert.throws(
      () => snapshot.register('forbidden', createTool('forbidden', 'forbidden'), 'general'),
      /snapshot is read-only/
    )
  })

  void test('keeps an unregistered provider tool in the current snapshot but reports a stale live claim', () => {
    const registry = new ToolRegistry()
    const providerTool = createTool('provider', 'provider_tool')
    const provider: ToolProvider = {
      id: 'fixture-provider',
      kind: 'plugin',
      label: 'Fixture provider',
      listTools: () => [
        {
          name: 'provider_tool',
          tool: providerTool,
          categoryId: 'general',
        },
      ],
    }
    registry.registerProvider(provider)
    const snapshot = registry.captureTurnCapabilitySnapshot()
    const advertisedSignature = snapshot.getRegistrationSignature('provider_tool')

    registry.unregisterProvider(provider.id)

    assert.equal(snapshot.get('provider_tool'), providerTool)
    assert.equal(snapshot.getRegistrationSignature('provider_tool'), advertisedSignature)
    assert.equal(snapshot.getCurrentRegistrationSignature('provider_tool'), null)
  })
})
