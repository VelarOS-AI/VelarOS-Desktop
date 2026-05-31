/**
 * @test-meta
 * title: 团队执行调度
 * summary: 服务 · 团队：验证团队执行调度的核心行为与回归场景。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildExecutionWaves } from '@velaros/agent-runtime'

test('buildExecutionWaves groups dependency layers into execution waves', () => {
  const waves = buildExecutionWaves([
    { id: 'discover', dependsOn: [] },
    { id: 'prepare-a', dependsOn: ['discover'] },
    { id: 'prepare-b', dependsOn: ['discover'] },
    { id: 'synthesize', dependsOn: ['prepare-a', 'prepare-b'] },
  ] as any)

  assert.deepEqual(
    waves.map((wave) => wave.map((node) => node.id)),
    [['discover'], ['prepare-a', 'prepare-b'], ['synthesize']]
  )
})

test('buildExecutionWaves throws when dependencies cannot be satisfied', () => {
  assert.throws(
    () =>
      buildExecutionWaves([
        { id: 'mutate', dependsOn: ['missing'] },
      ] as any),
    /无法满足的依赖关系/
  )
})
