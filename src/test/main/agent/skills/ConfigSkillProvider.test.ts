import assert from 'node:assert/strict'
import test from 'node:test'
import { DefaultSystemConfig } from '../../../../shared/constants/config'
import type { SystemConfig } from '../../../../shared/types'
import { ConfigSkillProvider } from '../../../../main/agent/skills'

function createProvider(systemConfig: SystemConfig): ConfigSkillProvider {
  return new ConfigSkillProvider({
    getSystemConfig: () => systemConfig,
  })
}

test('ConfigSkillProvider exposes enabled system config skills', () => {
  const provider = createProvider({
    ...DefaultSystemConfig,
    skills: {
      entries: [
        {
          id: 'global:coding-style',
          label: 'Coding style',
          description: '',
          enabled: true,
          roleIds: ['coder', 'single-model-agent'],
          priority: 80,
          markdown: '# Coding style',
          updatedAt: 1,
        },
        {
          id: 'global:disabled',
          label: 'Disabled',
          description: '',
          enabled: false,
          roleIds: ['coder'],
          priority: 90,
          markdown: '# Disabled',
          updatedAt: 1,
        },
      ],
    },
  })

  const skills = provider.listSkills()

  assert.equal(skills.length, 1)
  assert.equal(skills[0]?.id, 'global:coding-style')
  assert.deepEqual(skills[0]?.roleIds, ['coder', 'single-model-agent'])
  assert.equal(skills[0]?.sourceKind, 'global')
  assert.equal(skills[0]?.sourceId, 'system-config-skills')
})
