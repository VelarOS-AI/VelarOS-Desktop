/**
 * @test-meta
 * title: 配置技能提供者
 * summary: 主进程 · 智能体技能：配置技能提供者的加载、配置与提供方式。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ConfigSkillProvider } from '../../../../main/agent/skills'
import { DefaultSystemConfig } from '../../../../shared/constants/config'
import type { SystemConfig } from '../../../../shared/types'

function createProvider(systemConfig: SystemConfig): ConfigSkillProvider {
  return new ConfigSkillProvider({
    get systemConfig() {
      return systemConfig
    },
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
          roleIds: ['coder', 'solo-agent'],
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
  assert.deepEqual(skills[0]?.roleIds, ['coder', 'solo-agent'])
  assert.equal(skills[0]?.sourceKind, 'global')
  assert.equal(skills[0]?.sourceId, 'system-config-skills')
})
