import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  createScheduledTasksBundledModDefinition,
  ScheduledTasksSkillId,
} from '../../../../../src/mods/scheduled-tasks/manifest'

void describe('Scheduled Tasks Mod registration', () => {
  void test('declares and binds every tool and companion skill through the Mod surface', () => {
    const definition = createScheduledTasksBundledModDefinition()
    const declaredTools = definition.manifest.contributes.tools.map(({ name }) => name).sort()
    const boundTools = Object.keys(definition.bindings.tools).sort()
    const declaredSkills = definition.manifest.contributes.skills.map(({ id }) => id).sort()
    const boundSkills = Object.keys(definition.bindings.skills).sort()

    assert.deepEqual(declaredTools, boundTools)
    assert.deepEqual(declaredSkills, boundSkills)
    assert.deepEqual(declaredSkills, [ScheduledTasksSkillId])
    assert.equal(definition.bindings.tools['schedule:propose']?.usageSkillId, ScheduledTasksSkillId)
    assert.match(definition.bindings.skills[ScheduledTasksSkillId]?.markdown ?? '', /无人值守边界/u)
  })

  void test('keeps Scheduled Tasks implementations out of the Host builtin tool collection', () => {
    const source = readFileSync(
      new URL('../../../../../src/main/tools/ToolCollections.ts', import.meta.url),
      'utf8'
    )

    assert.doesNotMatch(
      source,
      /ScheduledTask\.tool|scheduledTaskManagementTools|schedule:propose/u
    )
    assert.match(source, /scheduling:\s*\{\}/u)
  })
})
