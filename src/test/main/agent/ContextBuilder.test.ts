import assert from 'node:assert/strict'
import test from 'node:test'
import { ContextBuilder } from '../../../main/agent/ContextBuilder'
import { createSkillPromptSegment } from '../../../main/agent/prompts'

test('ContextBuilder assembles built-in, registered, dynamic, and user prompt segments', () => {
  const context = new ContextBuilder()
    .withSegment('role', 'stable', 'role prompt')
    .withDynamicSegment('runtime-state', 'runtime prompt')
    .build(
      { systemPromptAppend: 'user preference' },
      { facts: { shouldInjectVisualWidgetPrompt: true } }
    )

  assert.match(context.systemPrompt, /你是 VelarOS Desktop/)
  assert.match(context.systemPrompt, /role prompt/)
  assert.match(context.systemPrompt, /runtime prompt/)
  assert.match(context.systemPrompt, /show_widget/)
  assert.match(context.systemPrompt, /用户附加提示词：\nuser preference/)
  assert.ok(context.stableCutoff < context.systemPrompt.length)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    [
      'core.identity',
      'runtime.visual-widget-tools',
      'inline.role',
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
    ['core.identity', 'skill.coder', 'runtime.datetime']
  )
})

test('ContextBuilder can omit a registered prompt segment for adaptive assembly', () => {
  const context = new ContextBuilder()
    .withoutPromptSegment('runtime.datetime', 'clock is not needed for this request')
    .build()

  assert.doesNotMatch(context.systemPrompt, /当前时间：/)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    ['core.identity']
  )
})
