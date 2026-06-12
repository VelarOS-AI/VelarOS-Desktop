/**
 * @test-meta
 * title: 设计原则与新增机制评审闸
 * summary: 质量元测试：设计原则文档与 PR 模板必须约束新增平行机制。
 * area: quality
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const RootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

function readRepositoryFile(path: string): string {
  const absolutePath = resolve(RootDir, path)

  assert.equal(existsSync(absolutePath), true, `${path} must exist`)

  return readFileSync(absolutePath, 'utf8')
}

test('design principles document captures the anti-parallel-mechanism rules', () => {
  const markdown = readRepositoryFile('docs/design-principles.md')

  for (const principle of ['空间一等公民', '确定性优先', '默认即正确', '按作用时长分层', '删除优先于兼容']) {
    assert.match(markdown, new RegExp(principle, 'u'))
  }

  assert.match(markdown, /同一意图/u)
  assert.match(markdown, /多套平行机制/u)
  assert.match(markdown, /为什么现有机制不能表达/u)
})

test('pull request template requires review before adding new mechanisms', () => {
  const markdown = readRepositoryFile('.github/pull_request_template.md')

  assert.match(markdown, /为什么现有机制不能表达/u)

  for (const concept of ['模式', '工具', '会话参数', 'Planner', '协调器']) {
    assert.match(markdown, new RegExp(concept, 'u'))
  }
})
