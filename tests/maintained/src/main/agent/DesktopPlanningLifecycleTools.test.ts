import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { createDesktopAgentCapabilityPorts } from '../../../../../src/main/agent/DesktopAgentRuntimePolicy'
import { AllToolCollections } from '../../../../../src/main/tools/ToolCollections'

void describe('Desktop planning lifecycle tools', () => {
  void test('keeps goal and plan lifecycle controls resident on the main Desktop agent', () => {
    const planning = AllToolCollections.find(({ categoryId }) => categoryId === 'planning')
    assert.ok(planning)

    const entries = Object.entries(planning.tools)
    const goalCreate = entries.find(([name]) => name === 'goal:create')?.[1]
    const goalUpdate = entries.find(([name]) => name === 'goal:update')?.[1]
    const planUpdate = entries.find(([name]) => name === 'plan:update')?.[1]
    assert.ok(goalCreate)
    assert.ok(goalUpdate)
    assert.ok(planUpdate)
    assert.equal(goalUpdate.schema.safeParse({ status: 'paused' }).success, true)
    assert.equal(goalUpdate.schema.safeParse({ status: 'active' }).success, true)
    assert.equal(goalUpdate.schema.safeParse({ status: 'cancelled' }).success, true)
    assert.equal(planUpdate.schema.safeParse({ lifecycle: 'paused' }).success, true)
    assert.equal(planUpdate.schema.safeParse({ lifecycle: 'active' }).success, true)
    assert.equal(planUpdate.schema.safeParse({ lifecycle: 'completed' }).success, true)

    const ports = createDesktopAgentCapabilityPorts()
    const general = (ports.extensions ?? []).find(
      ({ descriptor }) => descriptor.id === 'velaros.desktop.general'
    )
    assert.ok(general)
    const toolNames = general.descriptor.toolNames ?? []
    assert.equal(toolNames.includes('goal:create'), true)
    assert.equal(toolNames.includes('goal:update'), true)
    assert.equal(toolNames.includes('plan:update'), true)
    assert.equal(
      general.descriptor.categories?.find(({ id }) => id === 'planning')?.toolOs.defaultState,
      'resident'
    )
  })
})
