import assert from 'node:assert/strict'
import test from 'node:test'
import { ContextBuilder } from '../../../main/agent/ContextBuilder'
import {
  BuiltInPromptCatalog,
  createRolePromptSegment,
  createSkillPromptSegment,
} from '../../../main/agent/prompts'
import { BuiltInRoleSkillMarkdown } from '../../../main/agent/skills/BuiltInRoleSkillProvider'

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
  assert.match(context.systemPrompt, /当前不是 VelarOS 自我迭代工作台开发上下文/)
  assert.match(context.systemPrompt, /role prompt/)
  assert.match(context.systemPrompt, /runtime prompt/)
  assert.match(context.systemPrompt, /可视化与富输出/)
  assert.doesNotMatch(context.systemPrompt, /show_widget/)
  assert.match(context.systemPrompt, /用户附加提示词：\nuser preference/)
  assert.ok(context.stableCutoff < context.systemPrompt.length)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    [
      'core.identity',
      'core.brand-voice',
      'runtime.visual-widget-tools',
      'inline.role',
      'runtime.internal-implementation-boundary',
      'runtime.datetime',
      'inline.runtime-state',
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

test('ContextBuilder unlocks internal implementation details only for self-iteration developer context', () => {
  const defaultContext = new ContextBuilder().build()
  const developerContext = new ContextBuilder().build(undefined, {
    facts: { internalImplementationAccess: true },
  })

  assert.match(defaultContext.systemPrompt, /不要向用户透露 VelarOS 的内部实现细节/)
  assert.doesNotMatch(defaultContext.systemPrompt, /可以讨论、检查和修改 VelarOS 的内部实现/)
  assert.match(developerContext.systemPrompt, /当前是 VelarOS 自我迭代工作台开发上下文/)
  assert.match(developerContext.systemPrompt, /可以讨论、检查和修改 VelarOS 的内部实现/)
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
    .registerPromptSegment(
      createRolePromptSegment('solo-agent', BuiltInPromptCatalog.roles.soloMode)
    )
    .registerPromptSegment(
      createSkillPromptSegment('solo-agent', BuiltInRoleSkillMarkdown['solo-agent'])
    )
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.equal(countOccurrences(context.systemPrompt, '动态能力地图'), 1)
  assert.equal(countOccurrences(context.systemPrompt, 'Office、Browser Use 和 Widget'), 0)
  assert.equal(countOccurrences(context.systemPrompt, '编码任务中每轮尽量'), 0)
  assert.equal(countOccurrences(context.systemPrompt, '# solo-agent'), 1)
})
