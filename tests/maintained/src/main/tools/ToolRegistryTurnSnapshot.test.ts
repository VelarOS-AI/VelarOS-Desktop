import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  createToolTransportNamePlan,
  ProviderToolNamePattern,
} from '@velaros-ai/agent'
import { z } from 'zod'

import { BuiltinProvider } from '../../../../../src/main/tools/BuiltinProvider'
import type { ToolProvider } from '../../../../../src/main/tools/Provider'
import { ToolRegistry } from '../../../../../src/main/tools/ToolRegistry'
import type { ToolContext, VelaTool } from '../../../../../src/main/tools/ToolTypes'

/**
 * 注册期能力投影（`ToolRegistry.withCapabilityProjection`）让注册表持有的是**投影后的包装
 * 对象**，而不是调用方传进去的那一份，所以「实现身份」不能再用对象同一性来断言。改成跑一次
 * `execute` 读回它的版本串：断的还是同一条不变量——快照指向的是捕获那一刻的实现。
 */
async function runVersion(tool: ReturnType<ToolRegistry['get']>): Promise<unknown> {
  assert.ok(tool, 'expected the snapshot to still resolve the tool')
  return await tool.execute({}, {} as ToolContext)
}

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
  void test('all built-in tools compile to unique provider-safe transport names', () => {
    const canonicalNames = new BuiltinProvider().listTools().map((registration) => registration.name)
    const plan = createToolTransportNamePlan(canonicalNames)

    assert.equal(Object.keys(plan.canonicalToProvider).length, canonicalNames.length)
    assert.equal(new Set(Object.values(plan.canonicalToProvider)).size, canonicalNames.length)
    for (const canonicalName of canonicalNames) {
      const providerName = plan.canonicalToProvider[canonicalName]
      assert.ok(providerName, `missing provider alias for ${canonicalName}`)
      assert.match(providerName, ProviderToolNamePattern)
      assert.equal(plan.providerToCanonical[providerName], canonicalName)
    }
  })

  void test('keeps descriptors and implementation identity frozen while validating the live source', async () => {
    const registry = new ToolRegistry()
    const oldTool = createTool('old')
    const newTool = createTool('new')
    registry.register('fixture:tool', oldTool, 'general')
    const oldSignature = registry.getRegistrationSignature('fixture:tool')
    const snapshot = registry.captureTurnCapabilitySnapshot()
    const snapshotRevision = snapshot.getCapabilityRevision()

    registry.register('fixture:tool', newTool, 'general', undefined, { override: true })
    registry.register('fixture:next_turn_only', createTool('next', 'fixture:next_turn_only'), 'general')

    assert.equal(await runVersion(snapshot.get('fixture:tool')), 'old')
    assert.equal(await runVersion(registry.get('fixture:tool')), 'new')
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

  void test('keeps an unregistered provider tool in the current snapshot but reports a stale live claim', async () => {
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

    assert.equal(await runVersion(snapshot.get('provider:tool')), 'provider')
    assert.equal(registry.get('provider:tool'), undefined)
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
