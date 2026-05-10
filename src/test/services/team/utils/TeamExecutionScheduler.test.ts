import assert from 'node:assert/strict'
import { test } from 'bun:test'
import { buildExecutionWaves } from '../../../../main/services/team/utils/TeamExecutionScheduler'

test('buildExecutionWaves groups dependency layers into execution waves', () => {
  const waves = buildExecutionWaves([
    { id: 'discover', dependsOn: [] },
    { id: 'prepare-a', dependsOn: ['discover'] },
    { id: 'prepare-b', dependsOn: ['discover'] },
    { id: 'synthesize', dependsOn: ['prepare-a', 'prepare-b'] },
  ] as never)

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
      ] as never),
    /无法满足的依赖关系/
  )
})
