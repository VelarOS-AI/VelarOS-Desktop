/**
 * @test-meta
 * title: 智能体技能仓库
 * summary: 主进程 · 智能体技能：智能体技能仓库的加载、配置与提供方式。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { AgentRoleId } from '@velaros/core/types'

import {
  type AgentSkillProvider,
  AgentSkillRepository,
  BuiltinRoleProvider,
  createSkillDefinition,
} from '../../../../main/agent/skills'

function createProvider(
  id: string,
  skills: Array<{
    id: string
    roleIds: AgentRoleId[]
    priority: number
    markdown: string
  }>
): AgentSkillProvider {
  return {
    id,
    kind: 'project',
    label: `Provider ${id}`,
    listSkills: () =>
      skills.map((skill) =>
        createSkillDefinition({
          ...skill,
          label: skill.id,
          provider: { id, kind: 'project' },
        })
      ),
  }
}

test('AgentSkillRepository exposes built-in role skills as role markdown', () => {
  const repository = new AgentSkillRepository([new BuiltinRoleProvider()])

  assert.match(repository.getSkillMarkdownForRole('coder'), /# coder/)
  assert.match(repository.getSkillMarkdownForRole('browser'), /# browser/)
  assert.match(repository.getSkillMarkdownForRole('solo-agent'), /# solo-agent/)
  assert.deepEqual(
    repository.listSkillsForRole('chat').map((skill) => skill.id),
    ['builtin-role:chat']
  )
})

test('AgentSkillRepository composes skills by priority and descriptor id', () => {
  const repository = new AgentSkillRepository([
    createProvider('project:a', [
      {
        id: 'project:late',
        roleIds: ['coder'],
        priority: 20,
        markdown: '## project late',
      },
      {
        id: 'project:early',
        roleIds: ['coder'],
        priority: 10,
        markdown: '## project early',
      },
    ]),
  ])

  assert.equal(
    repository.getSkillMarkdownForRole('coder', ['project:early', 'project:late']),
    '## project early\n\n## project late'
  )
  assert.deepEqual(
    repository
      .listSkillsForRole('coder', ['project:early', 'project:late'])
      .map((skill) => skill.id),
    ['project:early', 'project:late']
  )
  assert.equal(repository.getSkillMarkdownForRole('coder'), '')
})

test('AgentSkillRepository reads one role-visible skill by id', () => {
  const repository = new AgentSkillRepository([
    createProvider('project:a', [
      {
        id: 'project:coding-style',
        roleIds: ['coder'],
        priority: 10,
        markdown: '# Coding style\n\nUse focused tests.',
      },
    ]),
  ])

  const skill = repository.readSkillForRole('coder', 'project:coding-style', [
    'project:coding-style',
  ])

  assert.equal(skill?.id, 'project:coding-style')
  assert.match(skill?.markdown ?? '', /focused tests/)
  assert.equal(repository.readSkillForRole('chat', 'project:coding-style', ['project:coding-style']), null)
  // Claude Code 语义：角色可见即可按需读取，不要求先被选中。
  assert.equal(
    repository.readSkillForRole('coder', 'project:coding-style')?.id,
    'project:coding-style'
  )
})

test('AgentSkillRepository replaces duplicate skill ids and updates role indexes', () => {
  const repository = new AgentSkillRepository([
    createProvider('project:a', [
      {
        id: 'shared',
        roleIds: ['chat'],
        priority: 0,
        markdown: '# stale',
      },
    ]),
    createProvider('project:b', [
      {
        id: 'shared',
        roleIds: ['coder'],
        priority: 0,
        markdown: '# fresh',
      },
    ]),
  ])

  assert.equal(repository.getSkillMarkdownForRole('chat', ['shared']), '')
  assert.equal(repository.getSkillMarkdownForRole('coder', ['shared']), '# fresh')
})
