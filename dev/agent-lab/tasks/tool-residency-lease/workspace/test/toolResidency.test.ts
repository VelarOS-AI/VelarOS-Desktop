import { describe, expect, test } from 'bun:test'

import { ToolResidencyPlanner } from '../src/toolResidency'

function createPlanner(): ToolResidencyPlanner {
  return new ToolResidencyPlanner([
    { id: 'general', tools: ['tooling:map'], enabledByDefault: true },
    { id: 'project-files', tools: ['project:list', 'project:read'], enabledByDefault: true },
    { id: 'project-execution', tools: ['project:run'], enabledByDefault: false },
  ])
}

describe('tool residency leases', () => {
  test('pins an explicitly paged-in default category through its lease', () => {
    const planner = createPlanner()
    expect(planner.selectToolSchemas(1)).toEqual(['tooling:map'])

    planner.pageIn('project-files', 2)
    planner.beginTurn(3)

    expect(planner.hasResidencyLease('project-files')).toBe(true)
    expect(planner.selectToolSchemas(1)).toEqual(['project:list', 'project:read'])
  })

  test('expires only budget priority without disabling the category', () => {
    const planner = createPlanner()
    planner.pageIn('project-files', 2)
    planner.beginTurn(5)

    expect(planner.hasResidencyLease('project-files')).toBe(false)
    expect(planner.isEnabled('project-files')).toBe(true)
    expect(planner.selectToolSchemas(1)).toEqual(['tooling:map'])
  })

  test('uses the same lease semantics for dynamically enabled categories', () => {
    const planner = createPlanner()
    planner.pageIn('project-execution', 4)
    planner.beginTurn(5)

    expect(planner.isEnabled('project-execution')).toBe(true)
    expect(planner.hasResidencyLease('project-execution')).toBe(true)
    expect(planner.selectToolSchemas(1)).toEqual(['project:run'])

    planner.beginTurn(7)
    expect(planner.hasResidencyLease('project-execution')).toBe(false)
    expect(planner.isEnabled('project-execution')).toBe(true)
  })

  test('fails closed for unknown categories', () => {
    const planner = createPlanner()
    expect(() => planner.pageIn('project-guessed', 1)).toThrow(
      'Unknown tool category: project-guessed'
    )
  })
})
