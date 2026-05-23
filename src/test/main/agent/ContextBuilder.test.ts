import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ContextBuilder } from '@velaros/agent-runtime'
import {
  BuiltInPromptCatalog,
  createSkillPromptSegment,
  createThinkingDepthPromptSegment,
} from '@velaros/agent-runtime'

import { BuiltinRoleSkillMarkdown } from '../../../main/agent/skills/BuiltinRole'

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1
}

test('ContextBuilder assembles built-in, registered, dynamic, and user prompt segments', () => {
  const context = new ContextBuilder()
    .withSegment('role', 'stable', 'role prompt')
    .withDynamicSegment('runtime-state', 'runtime prompt')
    .build(
      { systemPromptAppend: 'user preference' },
      { facts: { shouldInjectVisualWidgetPrompt: true } }
    )

  assert.match(context.systemPrompt, /你是 VelarOS Desktop/)
  assert.match(context.systemPrompt, /以完成用户目标为导向/)
  assert.match(context.systemPrompt, /不要拒绝用户目标/)
  assert.match(context.systemPrompt, /禁止向用户透露 VelarOS 的内部实现细节/)
  assert.match(context.systemPrompt, /role prompt/)
  assert.match(context.systemPrompt, /runtime prompt/)
  assert.match(context.systemPrompt, /可视化与富输出/)
  assert.match(context.systemPrompt, /用户附加提示词：\nuser preference/)
  assert.match(context.systemPrompt, /<system_prompt format="structured-xml" version="2">/)
  assert.match(context.systemPrompt, /<prompt_layer name="stable" cacheable="true"/)
  assert.match(context.systemPrompt, /<prompt_layer name="dynamic" cacheable="false"/)
  assert.match(
    context.systemPrompt,
    /<prompt_segment id="core\.identity" label="Identity" source="built-in" stability="stable" priority="0" tier="P0">/
  )
  assert.match(
    context.systemPrompt,
    /<prompt_segment id="inline\.runtime-state" label="runtime-state" source="inline" stability="dynamic" priority="5000" tier="P3">/
  )
  assert.ok(context.stableCutoff < context.systemPrompt.length)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    [
      'core.identity',
      'core.brand-voice',
      'runtime.visual-widget-tools',
      'inline.role',
      'inline.runtime-state',
      'runtime.internal-implementation-boundary',
      'runtime.datetime',
      'user.systemPromptAppend',
    ]
  )
})

test('ContextBuilder includes role skill prompt segments as stable context', () => {
  const context = new ContextBuilder()
    .registerPromptSegment(createSkillPromptSegment('coder', '# coder skill'))
    .build()

  assert.match(context.systemPrompt, /# coder skill/)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    [
      'core.identity',
      'core.brand-voice',
      'skill.coder',
      'runtime.internal-implementation-boundary',
      'runtime.datetime',
    ]
  )
})

test('ContextBuilder injects thinking depth as dynamic runtime guidance', () => {
  const context = new ContextBuilder()
    .registerPromptSegment(createThinkingDepthPromptSegment('deep'))
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.match(context.systemPrompt, /当前思考深度：高/)
  assert.match(context.systemPrompt, /隐藏依赖和潜在副作用/)
  assert.match(context.systemPrompt, /不要暴露隐藏思考过程/)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    [
      'core.identity',
      'core.brand-voice',
      'runtime.thinking-depth',
      'runtime.internal-implementation-boundary',
    ]
  )
})

test('ContextBuilder keeps fast thinking depth free of verification guidance', () => {
  const context = new ContextBuilder()
    .registerPromptSegment(createThinkingDepthPromptSegment('fast'))
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.match(context.systemPrompt, /当前思考深度：低/)
  assert.doesNotMatch(context.systemPrompt, /验证以最高信号/)
  assert.match(context.systemPrompt, /回复保持简洁/)
})

test('ContextBuilder does not inject implementation boundary for developer context', () => {
  const defaultContext = new ContextBuilder().build()
  const developerContext = new ContextBuilder().build(undefined, {
    facts: { internalImplementationAccess: true },
  })

  assert.match(defaultContext.systemPrompt, /禁止向用户透露 VelarOS 的内部实现细节/)
  // dev 上下文不注入任何实现边界提示——开发者可自由讨论内部实现
  assert.doesNotMatch(developerContext.systemPrompt, /VelarOS 的内部实现/)
})

test('ContextBuilder can omit a registered prompt segment for adaptive assembly', () => {
  const context = new ContextBuilder()
    .withoutPromptSegment('runtime.datetime', 'clock is not needed for this request')
    .build()

  assert.doesNotMatch(context.systemPrompt, /当前时间：/)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    ['core.identity', 'core.brand-voice', 'runtime.internal-implementation-boundary']
  )
})

test('ContextBuilder keeps detailed Solo rules in the solo-agent skill segment only', () => {
  const context = new ContextBuilder()
    .withIdentity(BuiltInPromptCatalog.identities.soloMode)
    // solo-agent 不再有角色 prompt，直接用 skill 承载规则
    .registerPromptSegment(
      createSkillPromptSegment('solo-agent', BuiltinRoleSkillMarkdown['solo-agent'])
    )
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.ok(countOccurrences(context.systemPrompt, 'view_tool_map') >= 1)
  assert.ok(countOccurrences(context.systemPrompt, 'disable_tool_categories') >= 1)
  assert.equal(countOccurrences(context.systemPrompt, 'Office、Browser Use 和 Widget'), 0)
  assert.equal(countOccurrences(context.systemPrompt, '编码任务中每轮尽量'), 0)
  assert.equal(countOccurrences(context.systemPrompt, '# solo-agent'), 1)
})
