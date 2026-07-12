import { describe, expect, test } from 'bun:test'

import { WorkspaceSpaceKind } from '../../../packages/core/src/constants/workspaceSpaces'
import type { AgentSkillDefinition } from '../../../src/main/agent/skills/AgentSkillProvider'
import { AgentSkillRepository } from '../../../src/main/agent/skills/AgentSkillRepository'

// 锁死"显式选中优先于空间过滤"契约(skills 电池抓到:system 空间选中 browser-only 的
// web-data-harvest 被静默吞掉——既不注入"命中 Skill"段、tool_read 也 404)。
// workspaceSpaces 只收敛泛化索引,不否决用户亲手选中的技能。

function skillDef(overrides: Partial<AgentSkillDefinition>): AgentSkillDefinition {
  return {
    id: 'x',
    label: '技能',
    sourceKind: 'builtin',
    sourceId: 'test-provider',
    roleIds: ['operator' as AgentSkillDefinition['roleIds'][number]],
    priority: 100,
    userVisible: true,
    markdown: '# 技能正文',
    enabled: true,
    skillKind: 'capability',
    ...overrides,
  }
}

const browserOnlySkill = skillDef({
  id: 'web-data-harvest',
  label: '网页数据采集成表',
  markdown: '# 网页数据采集成表\n采集流程…',
  workspaceSpaces: [WorkspaceSpaceKind.Browser],
})
const genericSkill = skillDef({
  id: 'generic-skill',
  label: '通用技能',
  markdown: '# 通用技能',
})

const repository = new AgentSkillRepository([
  {
    id: 'test-provider',
    kind: 'builtin',
    label: '测试',
    listSkills: () => [browserOnlySkill, genericSkill],
  },
])

const operator = 'operator' as Parameters<AgentSkillRepository['listSkillsForRole']>[0]

describe('显式选中优先于技能空间过滤', () => {
  test('system 空间的泛化索引不含 browser-only 技能(过滤仍生效)', () => {
    const listed = repository.listSkillsForRole(operator, [], WorkspaceSpaceKind.System)
    expect(listed.map((skill) => skill.id)).toEqual(['generic-skill'])
  })

  test('system 空间显式选中 browser-only 技能 → 仍进入"命中 Skill"注入段', () => {
    const markdown = repository.getSkillMarkdownForRole(
      operator,
      ['web-data-harvest'],
      [],
      WorkspaceSpaceKind.System
    )
    expect(markdown).toContain('skill:web-data-harvest')
    expect(markdown).toContain('显式选择')
  })

  test('未选中时 browser-only 技能不出现在注入段(不回退空间语义)', () => {
    const markdown = repository.getSkillMarkdownForRole(
      operator,
      ['generic-skill'],
      [],
      WorkspaceSpaceKind.System
    )
    expect(markdown).not.toContain('skill:web-data-harvest')
  })

  test('选中后 tool_read 跨空间可读全文(不再 404)', () => {
    const skill = repository.readSkillForRole(
      operator,
      'web-data-harvest',
      ['web-data-harvest'],
      WorkspaceSpaceKind.System
    )
    expect(skill?.markdown).toContain('网页数据采集成表')
  })

  test('未选中时 tool_read 跨空间仍不可读(空间过滤兜底)', () => {
    const skill = repository.readSkillForRole(
      operator,
      'web-data-harvest',
      [],
      WorkspaceSpaceKind.System
    )
    expect(skill).toBeNull()
  })
})
