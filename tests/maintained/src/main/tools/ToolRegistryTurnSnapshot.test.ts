import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { z } from 'zod'

import type { ToolProvider } from '../../../../../apps/desktop/src/main/tools/Provider'
import { ToolRegistry } from '../../../../../apps/desktop/src/main/tools/ToolRegistry'
import type { VelaTool } from '../../../../../apps/desktop/src/main/tools/ToolTypes'

function createTool(version: string, name = 'fixture:tool'): VelaTool {
  return {
    name,
    category: 'general',
    role: 'execute',
    description: `fixture ${version}`,
    schema: z.object({}),
    permissions: [],
    execute: async () => version,
  }
}

void describe('ToolRegistry turn capability snapshot', () => {
  void test('keeps descriptors and implementation identity frozen while validating the live source', () => {
    const registry = new ToolRegistry()
    const oldTool = createTool('old')
    const newTool = createTool('new')
    registry.register('fixture:tool', oldTool, 'general')
    const oldSignature = registry.getRegistrationSignature('fixture:tool')
    const snapshot = registry.captureTurnCapabilitySnapshot()
    const snapshotRevision = snapshot.getCapabilityRevision()

    registry.register('fixture:tool', newTool, 'general', undefined, { override: true })
    registry.register('fixture:next_turn_only', createTool('next', 'fixture:next_turn_only'), 'general')

    assert.equal(snapshot.get('fixture:tool'), oldTool)
    assert.equal(snapshot.getRegistrationSignature('fixture:tool'), oldSignature)
    assert.equal(
      snapshot.getCurrentRegistrationSignature('fixture:tool'),
      registry.getRegistrationSignature('fixture:tool')
    )
    assert.notEqual(
      snapshot.getCurrentRegistrationSignature('fixture:tool'),
      snapshot.getRegistrationSignature('fixture:tool')
    )
    assert.equal(snapshot.get('fixture:next_turn_only'), undefined)
    assert.equal(snapshot.names.includes('fixture:next_turn_only'), false)
    assert.equal(snapshot.getCapabilityRevision(), snapshotRevision)
    assert.notEqual(registry.getCapabilityRevision(), snapshotRevision)
    assert.throws(
      () => snapshot.register('fixture:forbidden', createTool('forbidden', 'fixture:forbidden'), 'general'),
      /snapshot is read-only/
    )
  })

  void test('keeps an unregistered provider tool in the current snapshot but reports a stale live claim', () => {
    const registry = new ToolRegistry()
    const providerTool = createTool('provider', 'provider:tool')
    const provider: ToolProvider = {
      id: 'fixture-provider',
      kind: 'plugin',
      label: 'Fixture provider',
      listTools: () => [
        {
          name: 'provider:tool',
          tool: providerTool,
          categoryId: 'general',
        },
      ],
    }
    registry.registerProvider(provider)
    const snapshot = registry.captureTurnCapabilitySnapshot()
    const advertisedSignature = snapshot.getRegistrationSignature('provider:tool')

    registry.unregisterProvider(provider.id)

    assert.equal(snapshot.get('provider:tool'), providerTool)
    assert.equal(snapshot.getRegistrationSignature('provider:tool'), advertisedSignature)
    assert.equal(snapshot.getCurrentRegistrationSignature('provider:tool'), null)
  })

  void test('resolves the transport identity of a registered non-resident tool without exposing it', () => {
    const registry = new ToolRegistry()
    registry.register(
      'office:create_word_document',
      createTool('office', 'office:create_word_document'),
      'office'
    )

    assert.equal(
      registry.resolveKnownCanonicalToolName('office__create_word_document'),
      'office:create_word_document'
    )
    assert.equal(registry.resolveKnownCanonicalToolName('office__unknown'), null)
  })
})
