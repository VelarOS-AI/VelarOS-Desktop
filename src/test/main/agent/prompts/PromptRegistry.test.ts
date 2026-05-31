/**
 * @test-meta
 * title: 提示词注册表
 * summary: 主进程 · 智能体提示词：提示词注册表的组装、片段与注入规则。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { PromptRegistry } from '@velaros/agent-runtime'

test('PromptRegistry composes registered prompt segments by stability and priority', () => {
  const registry = new PromptRegistry([
    {
      id: 'dynamic.runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: 20,
      render: () => 'runtime',
    },
    {
      id: 'stable.identity',
      stability: 'stable',
      source: 'built-in',
      priority: 0,
      render: () => 'identity',
    },
    {
      id: 'stable.role',
      stability: 'stable',
      source: 'role',
      priority: 10,
      render: () => 'role',
    },
  ])

  const composition = registry.compose()

  assert.deepEqual(
    composition.stableParts.map((part) => part.id),
    ['stable.identity', 'stable.role']
  )
  assert.deepEqual(
    composition.dynamicParts.map((part) => part.id),
    ['dynamic.runtime']
  )
})

test('PromptRegistry can suppress a segment without unregistering it', () => {
  const registry = new PromptRegistry([
    {
      id: 'capability.browser',
      stability: 'dynamic',
      source: 'runtime',
      priority: 0,
      render: () => 'browser active',
    },
  ])

  registry.suppress('capability.browser', 'browser runtime unavailable')
  assert.equal(registry.compose().dynamicParts.length, 0)
  assert.deepEqual(
    registry.compose().skipped.map(({ id, reason }) => ({ id, reason })),
    [
      {
        id: 'capability.browser',
        reason: 'browser runtime unavailable',
      },
    ]
  )

  registry.restore('capability.browser')
  assert.equal(registry.compose().dynamicParts[0]?.text, 'browser active')
})

test('PromptRegistry can activate segments from runtime facts', () => {
  const registry = new PromptRegistry([
    {
      id: 'capability.workspace',
      stability: 'dynamic',
      source: 'runtime',
      priority: 0,
      when: (context) => context.facts?.hasWorkspace === true,
      render: () => 'workspace available',
    },
  ])

  assert.equal(registry.compose({ facts: { hasWorkspace: false } }).dynamicParts.length, 0)
  assert.equal(
    registry.compose({ facts: { hasWorkspace: true } }).dynamicParts[0]?.text,
    'workspace available'
  )
})

test('PromptRegistry applies persisted segment overrides', () => {
  const registry = new PromptRegistry([
    {
      id: 'runtime.plan-maintenance',
      stability: 'dynamic',
      source: 'runtime',
      priority: 0,
      render: () => 'plan guidance',
    },
  ])

  const composition = registry.compose({
    overrides: [
      {
        id: 'runtime.plan-maintenance',
        enabled: false,
        reason: 'not useful for this installation',
        updatedAt: Date.now(),
      },
    ],
  })

  assert.equal(composition.dynamicParts.length, 0)
  assert.deepEqual(
    composition.skipped.map(({ id, reason }) => ({ id, reason })),
    [
      {
        id: 'runtime.plan-maintenance',
        reason: 'not useful for this installation',
      },
    ]
  )
})

test('PromptRegistry loads dynamic provider segments at composition time', () => {
  const registry = new PromptRegistry()
  registry.registerProvider({
    id: 'runtime-provider',
    load: (context) =>
      context.facts?.mode === 'coding'
        ? [
            {
              id: 'runtime.dynamic-coding',
              stability: 'dynamic',
              source: 'runtime',
              priority: 0,
              render: () => 'coding facts',
            },
          ]
        : [],
  })

  assert.equal(registry.compose({ facts: { mode: 'chat' } }).dynamicParts.length, 0)
  assert.equal(
    registry.compose({ facts: { mode: 'coding' } }).dynamicParts[0]?.text,
    'coding facts'
  )
})
