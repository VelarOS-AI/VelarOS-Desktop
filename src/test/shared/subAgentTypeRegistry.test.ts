/**
 * @test-meta
 * title: Sub-agent type registry
 * summary: 验证扩展子 Agent 类型注册表与路由配置。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveSubAgentTypeConfig, resolveSubAgentTypeDefinition } from '@velaros/agent-runtime'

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

function requirePromptAppend(typeId: Parameters<typeof resolveSubAgentTypeDefinition>[0]): string {
  const promptAppend = resolveSubAgentTypeDefinition(typeId).promptAppend

  assert.ok(promptAppend, `${typeId} should provide type-specific prompt guidance`)
  return promptAppend
}

test('readonly sub-agent prompts explicitly forbid workspace mutation', () => {
  for (const typeId of ['explore', 'review', 'ci'] as const) {
    const promptAppend = requirePromptAppend(typeId)

    assert.match(promptAppend, /只读/)
    assert.match(promptAppend, /不得(创建|新建)/)
    assert.match(promptAppend, /不得修改/)
    assert.match(promptAppend, /不得删除/)
    assert.match(promptAppend, /不得(移动|复制)/)
  }
})

test('verification sub-agent prompt requires command evidence and a verdict', () => {
  const promptAppend = requirePromptAppend('verify')

  assert.match(promptAppend, /不要修改/)
  assert.match(promptAppend, /命令/)
  assert.match(promptAppend, /输出/)
  assert.match(promptAppend, /VERDICT: PASS/)
  assert.match(promptAppend, /VERDICT: FAIL/)
  assert.match(promptAppend, /VERDICT: PARTIAL/)
})

test('sub-agent prompts stay VelarOS-specific instead of naming copied upstream products', () => {
  for (const typeId of ['explore', 'review', 'ci', 'verify'] as const) {
    assert.doesNotMatch(requirePromptAppend(typeId), /Claude Code|Anthropic/i)
  }
})
