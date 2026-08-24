import { randomInt } from 'node:crypto'

import type { RealTaskCase } from '@velaros-ai/agent-lab/workload'

const Surfaces = ['project', 'system', 'browser'] as const

export interface ScenarioSample {
  readonly seed: number
  readonly tasks: readonly RealTaskCase[]
}

function nextRandom(state: { value: number }): number {
  let value = state.value | 0
  value ^= value << 13
  value ^= value >>> 17
  value ^= value << 5
  state.value = value | 0
  return (value >>> 0) / 0x1_0000_0000
}

function shuffled<T>(values: readonly T[], state: { value: number }): T[] {
  const result = [...values]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(nextRandom(state) * (index + 1))
    ;[result[index], result[target]] = [result[target]!, result[index]!]
  }
  return result
}

export function automaticScenarioSeed(): number {
  return randomInt(1, 0x7fff_ffff)
}

export function sampleScenarios(input: {
  readonly catalog: readonly RealTaskCase[]
  readonly count: number
  readonly seed?: number
  readonly ids?: readonly string[]
}): ScenarioSample {
  if (!Number.isInteger(input.count) || input.count <= 0) {
    throw new Error('Scenario sample count must be a positive integer')
  }
  const seed = input.seed ?? automaticScenarioSeed()
  if (!Number.isInteger(seed) || seed < 0 || seed > 0x7fff_ffff) {
    throw new Error('Scenario seed must be an integer between 0 and 2147483647')
  }
  const ids = [...new Set((input.ids ?? []).map((id) => id.trim()).filter(Boolean))]
  if (ids.length > 0) {
    const byId = new Map(input.catalog.map((task) => [task.id, task]))
    const unknown = ids.filter((id) => !byId.has(id))
    if (unknown.length > 0) throw new Error(`Unknown scenario ids: ${unknown.join(', ')}`)
    return { seed, tasks: ids.map((id) => byId.get(id)!) }
  }
  if (input.count > input.catalog.length) {
    throw new Error(`Requested ${input.count} scenarios from a bank of ${input.catalog.length}`)
  }

  const state = { value: seed || 0x6d2b79f5 }
  const queues = new Map(
    Surfaces.map((surface) => [
      surface,
      shuffled(input.catalog.filter((task) => task.surface === surface), state),
    ])
  )
  const selected: RealTaskCase[] = []
  while (selected.length < input.count) {
    let progressed = false
    for (const surface of Surfaces) {
      const task = queues.get(surface)?.shift()
      if (!task) continue
      selected.push(task)
      progressed = true
      if (selected.length === input.count) break
    }
    if (!progressed) break
  }
  return { seed, tasks: selected }
}
