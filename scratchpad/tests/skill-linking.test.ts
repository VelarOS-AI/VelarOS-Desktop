import '../../src/shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { AgentRoleId } from '@velaros/core/types'

import {
  type AgentSkillProvider,
  AgentSkillRepository,
  BuiltinRoleProvider,
  createSkillDefinition,
} from '../../src/main/agent/skills'

function providerWithSkills(
  skills: Array<{
    id: string
    roleIds: AgentRoleId[]
    markdown: string
    autoInjectPromptFeatures?: readonly ['office']
  }>
): AgentSkillProvider {
  const provider: AgentSkillProvider = {
    id: 'scratchpad-provider',
    kind: 'project',
    label: 'Scratchpad provider',
    listSkills: () =>
      skills.map((skill) =>
        createSkillDefinition({
          ...skill,
          label: skill.id,
          description: `Use ${skill.id}`,
          provider,
          priority: 10,
        })
      ),
  }
  return provider
}

test('selected and prompt-feature skills inject links instead of full skill markdown', () => {
  const repository = new AgentSkillRepository([
    new BuiltinRoleProvider(),
    providerWithSkills([
      {
        id: 'manual-skill',
        roleIds: ['chat'],
        markdown: '# Manual body\n\nSecret selected instructions.',
      },
      {
        id: 'office-skill',
        roleIds: ['chat'],
        markdown: '# Office body\n\nSecret office instructions.',
        autoInjectPromptFeatures: ['office'],
      },
    ]),
  ])

  const selectedMarkdown = repository.getSkillMarkdownForRole('chat', ['manual-skill'])
  assert.match(selectedMarkdown, /# chat/u)
  assert.match(selectedMarkdown, /skill:manual-skill/u)
  assert.match(selectedMarkdown, /tool_read/u)
  assert.doesNotMatch(selectedMarkdown, /Secret selected instructions/u)

  const featureMarkdown = repository.getSkillMarkdownForRole('chat', [], ['office'])
  assert.match(featureMarkdown, /skill:office-skill/u)
  assert.doesNotMatch(featureMarkdown, /Secret office instructions/u)
})
