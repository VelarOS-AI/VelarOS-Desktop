/**
 * @test-meta
 * title: Sub-agent type registry
 * summary: 验证扩展子 Agent 类型注册表与路由配置。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveSubAgentTypeConfig,
  resolveSubAgentTypeDefinition,
} from '@velaros/agent-runtime'

test('resolveSubAgentTypeConfig covers extended Cursor-aligned types', () => {
  for (const typeId of ['shell', 'review', 'ci', 'experiment'] as const) {
    const config = resolveSubAgentTypeConfig(typeId)
    assert.equal(config.subagentType, typeId)
    assert.ok(config.toolCategories.length > 0)
    assert.ok(config.roleId)
  }
})

test('readonly defaults apply to explore and review', () => {
  assert.equal(resolveSubAgentTypeDefinition('explore').readonlyDefault, true)
  assert.equal(resolveSubAgentTypeDefinition('review').readonlyDefault, true)
  assert.equal(resolveSubAgentTypeDefinition('edit').readonlyDefault, false)
})
