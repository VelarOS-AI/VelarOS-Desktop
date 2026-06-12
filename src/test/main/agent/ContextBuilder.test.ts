/**
 * @test-meta
 * title: 上下文构建器
 * summary: 主进程 · 智能体：验证上下文构建器的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ContextBuilder } from '@velaros/agent-runtime'
import {
  BuiltInPromptCatalog,
  createSkillPromptSegment,
  createTextPromptSegment,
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
  assert.match(context.systemPrompt, /<sp v="2">/)
  assert.match(context.systemPrompt, /sp=system prompt/)
  assert.match(context.systemPrompt, /n=merged segment count/)
  assert.match(context.systemPrompt, /<layer name="stable" cache="1"/)
  assert.match(context.systemPrompt, /<layer name="dynamic" cache="0"/)
  assert.match(
    context.systemPrompt,
    /<seg id="core\.identity" src="built-in" st="stable" p="0" tier="P0">/
  )
  assert.match(
    context.systemPrompt,
    /<seg id="inline\.runtime-state" src="inline" st="dynamic" p="5000" tier="P3">/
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

test('ContextBuilder injects run strategy as dynamic runtime guidance', () => {
  const context = new ContextBuilder()
    .registerPromptSegment(createThinkingDepthPromptSegment('deep'))
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.match(context.systemPrompt, /当前运行策略：高/)
  assert.match(context.systemPrompt, /隐藏依赖和潜在副作用/)
  assert.match(context.systemPrompt, /不要暴露隐藏思考过程/)
  assert.deepEqual(
    context.segments.map((segment) => segment.id),
    [
      'core.identity',
      'core.brand-voice',
      'runtime.run-strategy',
      'runtime.internal-implementation-boundary',
    ]
  )
})

test('ContextBuilder keeps lightweight run strategy free of verification guidance', () => {
  const context = new ContextBuilder()
    .registerPromptSegment(createThinkingDepthPromptSegment('fast'))
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.match(context.systemPrompt, /当前运行策略：低/)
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

test('ContextBuilder trims low-priority prompt segments under a run profile', () => {
  const base = new ContextBuilder()
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()
  const context = new ContextBuilder()
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .withoutPromptSegment('runtime.internal-implementation-boundary', 'not relevant to merge check')
    .registerPromptSegment(
      createTextPromptSegment({
        id: 'runtime.large-low-priority',
        label: 'Large Low Priority',
        stability: 'dynamic',
        source: 'runtime',
        priority: 5_000,
        text: 'low priority context '.repeat(400),
      })
    )
    .build(
      undefined,
      {},
      {
        promptBudget: {
          profile: 'tiny',
          maxChars: base.systemPrompt.length + 200,
        },
      }
    )

  assert.doesNotMatch(context.systemPrompt, /low priority context/)
  assert.ok(
    context.skippedSegments.some(
      (segment) =>
        segment.id === 'runtime.large-low-priority' &&
        segment.reason.includes('trimmed by run profile tiny')
    )
  )
  assert.ok((context.promptBudget?.trimmedSegmentCount ?? 0) >= 1)
  assert.ok((context.promptBudget?.charsAfter ?? 0) <= base.systemPrompt.length + 200)
})

test('ContextBuilder uses minimal XML envelope for tiny run profile', () => {
  const context = new ContextBuilder()
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build(
      undefined,
      {},
      {
        promptBudget: {
          profile: 'tiny',
          maxChars: 4_000,
        },
      }
    )

  assert.match(context.systemPrompt, /<sp>\n<s>/)
  assert.match(context.systemPrompt, /<d>/)
  assert.doesNotMatch(context.systemPrompt, /<rules>/)
  assert.doesNotMatch(context.systemPrompt, /src="/)
  assert.doesNotMatch(context.systemPrompt, /tier="/)
})

test('ContextBuilder keeps detailed Solo rules in the solo-agent skill segment only', () => {
  const context = new ContextBuilder()
    .withIdentity(BuiltInPromptCatalog.identities.primaryAgent)
    // solo-agent 不再有角色 prompt，直接用 skill 承载规则
    .registerPromptSegment(
      createSkillPromptSegment('solo-agent', BuiltinRoleSkillMarkdown['solo-agent'])
    )
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .build()

  assert.equal(countOccurrences(context.systemPrompt, 'tool_batch'), 0)
  assert.ok(countOccurrences(context.systemPrompt, 'tool_map') >= 1)
  assert.equal(countOccurrences(context.systemPrompt, 'tool_request'), 0)
  assert.ok(countOccurrences(context.systemPrompt, 'tool_replace') >= 1)
  assert.equal(countOccurrences(context.systemPrompt, 'tool_reflect'), 0)
  assert.equal(countOccurrences(context.systemPrompt, 'Office、Browser Use 和 Widget'), 0)
  assert.equal(countOccurrences(context.systemPrompt, '编码任务中每轮尽量'), 0)
  assert.equal(countOccurrences(context.systemPrompt, '# solo-agent'), 1)
})

test('ContextBuilder merges adjacent low-priority XML segments while preserving trace', () => {
  const context = new ContextBuilder()
    .withoutPromptSegment('runtime.datetime', 'clock is not relevant to this prompt check')
    .withoutPromptSegment('runtime.internal-implementation-boundary', 'not relevant to merge check')
    .registerPromptSegment(
      createTextPromptSegment({
        id: 'runtime.merge-a',
        label: 'Merge A',
        stability: 'dynamic',
        source: 'runtime',
        priority: 4_000,
        text: 'merge block a',
      })
    )
    .registerPromptSegment(
      createTextPromptSegment({
        id: 'runtime.merge-b',
        label: 'Merge B',
        stability: 'dynamic',
        source: 'runtime',
        priority: 4_010,
        text: 'merge block b',
      })
    )
    .build()

  assert.match(
    context.systemPrompt,
    /<seg id="runtime\.merge-a\+runtime\.merge-b" src="runtime" st="dynamic" p="4000-4010" tier="P3" n="2">/
  )
  assert.match(context.systemPrompt, /merge block a\n\nmerge block b/)
  assert.ok(context.segments.some((segment) => segment.id === 'runtime.merge-a'))
  assert.ok(context.segments.some((segment) => segment.id === 'runtime.merge-b'))
})
