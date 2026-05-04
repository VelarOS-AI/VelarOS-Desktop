import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import type { ToolProvider } from '../../main/tools/providers/ToolProvider'
import { ToolBootstrap } from '../../main/tools/ToolBootstrap'
import { ToolRegistry } from '../../main/tools/ToolRegistry'
import type { VelaTool } from '../../main/tools/ToolTypes'

const debugLogEntries: Array<{ message: string; args: unknown[] }> = []

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: (message: string, ...args: unknown[]) => {
      debugLogEntries.push({ message, args })
    },
    warn: () => undefined,
  }),
})

function resetDebugLogs(): void {
  debugLogEntries.length = 0
}

const visibleTool: VelaTool<Record<string, never>> = {
  description: 'visible tool',
  schema: z.object({}),
  permissions: [],
  execute: async () => null,
}

function createProvider(
  id: string,
  tools: Array<{ name: string; categoryId: 'general' | 'workspace-inspect' }>
): ToolProvider {
  return {
    id,
    kind: 'project-local',
    label: `Provider ${id}`,
    listTools: () =>
      tools.map((entry) => ({
        ...entry,
        tool: visibleTool,
      })),
  }
}

test('ToolRegistry registers tools through providers and exposes provider metadata', () => {
  const registry = new ToolRegistry()
  registry.registerProvider(
    createProvider('project-local:test', [
      { name: 'project_search', categoryId: 'workspace-inspect' },
      { name: 'project_note', categoryId: 'general' },
    ])
  )

  assert.deepEqual(registry.names.sort(), ['project_note', 'project_search'])
  assert.deepEqual(registry.providerDescriptors, [
    {
      id: 'project-local:test',
      kind: 'project-local',
      label: 'Provider project-local:test',
      enabled: true,
      toolCount: 2,
    },
  ])
  assert.equal(registry.getDescriptor('project_search')?.providerId, 'project-local:test')
  assert.equal(registry.getDescriptor('project_search')?.providerKind, 'project-local')
  assert.equal(
    registry
      .getOverviewWithDisabledTools([])
      .flatMap((entry) => entry.tools)
      .find((tool) => tool.name === 'project_note')?.providerId,
    'project-local:test'
  )
})

test('ToolRegistry can replace and unregister provider-owned tools', () => {
  const registry = new ToolRegistry()

  registry.registerProvider(createProvider('provider:a', [{ name: 'shared_tool', categoryId: 'general' }]))
  registry.registerProvider(
    createProvider('provider:b', [{ name: 'shared_tool', categoryId: 'workspace-inspect' }])
  )

  assert.equal(registry.getDescriptor('shared_tool')?.providerId, 'provider:b')
  assert.deepEqual(
    registry.providerDescriptors.map((provider) => [provider.id, provider.toolCount]),
    [
      ['provider:a', 0],
      ['provider:b', 1],
    ]
  )

  registry.unregisterProvider('provider:b')

  assert.equal(registry.getDescriptor('shared_tool'), null)
  assert.deepEqual(registry.providerDescriptors, [
    {
      id: 'provider:a',
      kind: 'project-local',
      label: 'Provider provider:a',
      enabled: true,
      toolCount: 0,
    },
  ])
})

test('ToolBootstrap registers configured providers only once', () => {
  const registry = new ToolRegistry()
  let calls = 0
  const provider: ToolProvider = {
    id: 'provider:bootstrap',
    kind: 'plugin',
    label: 'Bootstrap provider',
    listTools: () => {
      calls += 1
      return [{ name: 'boot_tool', categoryId: 'general', tool: visibleTool }]
    },
  }
  const bootstrap = new ToolBootstrap(registry, [provider])

  bootstrap.registerDefaults()
  bootstrap.registerDefaults()

  assert.equal(calls, 1)
  assert.deepEqual(registry.names, ['boot_tool'])
  assert.equal(registry.providerDescriptors[0]?.id, 'provider:bootstrap')
})

test('ToolBootstrap logs registered tool list once', () => {
  resetDebugLogs()
  const registry = new ToolRegistry()
  const provider: ToolProvider = {
    id: 'provider:bootstrap',
    kind: 'plugin',
    label: 'Bootstrap provider',
    listTools: () => [{ name: 'boot_tool', categoryId: 'general', tool: visibleTool }],
  }
  const bootstrap = new ToolBootstrap(registry, [provider])

  bootstrap.registerDefaults()
  bootstrap.registerDefaults()

  assert.deepEqual(
    debugLogEntries.map((entry) => entry.message),
    ['registered tools']
  )
  assert.deepEqual(debugLogEntries[0]?.args, [['boot_tool']])
})
