/**
 * @test-meta
 * title: 聊天 / 斜杠技能过滤
 * summary: 渲染层 · composer：斜杠查询判定与技能过滤纯函数。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  filterSlashSkillOptions,
  isSlashSkillQuery,
} from '../../../renderer/src/hooks/chat/composer/useComposerSlashSkillMenu'

const skills = [
  { id: 'install-plugin-from-github', label: '从 GitHub 安装资源插件', description: '手动安装资源插件' },
  { id: 'frontend-style', label: '前端实现规范', description: 'React 约定' },
  { id: 'commit-message', label: 'Commit message', description: 'Conventional commits' },
]

test('isSlashSkillQuery accepts short single-line slash input only', () => {
  assert.equal(isSlashSkillQuery('/'), true)
  assert.equal(isSlashSkillQuery('/前端'), true)
  assert.equal(isSlashSkillQuery(''), false)
  assert.equal(isSlashSkillQuery('hello'), false)
  assert.equal(isSlashSkillQuery('/multi\nline'), false)
  assert.equal(isSlashSkillQuery(`/${'x'.repeat(80)}`), false)
})

test('filterSlashSkillOptions matches id, label and description case-insensitively', () => {
  assert.equal(filterSlashSkillOptions(skills, '').length, 3)
  assert.deepEqual(
    filterSlashSkillOptions(skills, 'github').map((skill) => skill.id),
    ['install-plugin-from-github']
  )
  assert.deepEqual(
    filterSlashSkillOptions(skills, '前端').map((skill) => skill.id),
    ['frontend-style']
  )
  assert.deepEqual(
    filterSlashSkillOptions(skills, 'CONVENTIONAL').map((skill) => skill.id),
    ['commit-message']
  )
  assert.equal(filterSlashSkillOptions(skills, 'nope').length, 0)
})
