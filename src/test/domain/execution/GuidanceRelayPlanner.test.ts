/**
 * @test-meta
 * title: Guidance relay planner
 * summary: 领域 · 执行：验证主控 relay 规划解析与主线程消息生成。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildGuidanceRelayPrompt,
  extractGuidanceUserText,
  filterValidGuidanceRelays,
  normalizeGuidanceRelayPlan,
  parseGuidanceRelayPlan,
  resolveMainAgentGuidanceMessage,
} from '@velaros/agent-runtime'

test('extractGuidanceUserText reads string and text-part user messages', () => {
  assert.equal(extractGuidanceUserText({ role: 'user', content: '  hello  ' }), 'hello')
  assert.equal(
    extractGuidanceUserText({
      role: 'user',
      content: [{ type: 'text', text: 'line one' }, { type: 'text', text: 'line two' }],
    }),
    'line one\nline two'
  )
  assert.equal(extractGuidanceUserText({ role: 'assistant', content: 'nope' }), null)
})

test('parseGuidanceRelayPlan filters invalid relay targets', () => {
  const plan = parseGuidanceRelayPlan({
    understanding: 'Also check edge cases in auth flow.',
    relays: [
      { threadId: 'thread-1', message: 'Please inspect null/empty password handling.' },
      { threadId: 'missing-thread', message: 'ignored' },
    ],
    notifyMainAgent: true,
  })

  const relays = filterValidGuidanceRelays(plan, [
    {
      threadId: 'thread-1',
      title: 'Scan auth',
      description: null,
      prompt: 'Inspect src/auth',
      agentName: 'Scout',
      subagentType: 'explore',
    },
  ])

  assert.equal(relays.length, 1)
  assert.match(resolveMainAgentGuidanceMessage({ ...plan, relays }) ?? '', /主控补充/)
})

test('resolveMainAgentGuidanceMessage skips main queue when relays exist and notifyMainAgent=false', () => {
  const message = resolveMainAgentGuidanceMessage({
    understanding: 'Only sub-agent should act.',
    relays: [{ threadId: 'thread-1', message: 'Focus on token refresh.' }],
    notifyMainAgent: false,
  })

  assert.equal(message, null)
})

test('resolveMainAgentGuidanceMessage keeps relay-only guidance out of the main queue by default', () => {
  const message = resolveMainAgentGuidanceMessage({
    understanding: 'The relevant worker should include mobile breakpoints.',
    relays: [{ threadId: 'thread-1', message: 'Include mobile breakpoints in the scan.' }],
  })

  assert.equal(message, null)
})

test('buildGuidanceRelayPrompt tells the planner not to expose relay-only guidance to the main queue', () => {
  const prompt = buildGuidanceRelayPrompt({
    userGuidance: '移动端也看看',
    workers: [
      {
        threadId: 'thread-1',
        title: 'Scan layout',
        description: null,
        prompt: 'Inspect responsive layout',
        agentName: 'Scout',
        subagentType: 'explore',
      },
    ],
  })

  assert.match(prompt, /relay-only/i)
  assert.match(prompt, /main-agent follow-up/)
})

test('normalizeGuidanceRelayPlan keeps deferred follow-up guidance for the main agent', () => {
  const plan = parseGuidanceRelayPlan({
    understanding: 'The user wants a follow-up task after the auth scan finishes.',
    relays: [],
    mainAgent: {
      mode: 'deferred',
      message: 'After the auth scan completes, compare its result with the API gateway path.',
      dependsOnThreadIds: ['thread-1', 'missing-thread'],
      reason: 'The follow-up needs the auth scan result first.',
    },
  })

  const normalized = normalizeGuidanceRelayPlan(plan, [
    {
      threadId: 'thread-1',
      title: 'Scan auth',
      description: null,
      prompt: 'Inspect src/auth',
      agentName: 'Scout',
      subagentType: 'explore',
    },
  ])
  const message = resolveMainAgentGuidanceMessage(normalized)

  assert.deepEqual(normalized.mainAgent?.dependsOnThreadIds, ['thread-1'])
  assert.match(message ?? '', /主控搁置补充/)
  assert.match(message ?? '', /After the auth scan completes/)
  assert.match(message ?? '', /依赖子任务：thread-1/)
  assert.doesNotMatch(message ?? '', /missing-thread/)
})

test('resolveMainAgentGuidanceMessage supports relay plus deferred main-agent work', () => {
  const message = resolveMainAgentGuidanceMessage({
    understanding: 'Tell the active worker about edge cases and keep verification for later.',
    relays: [{ threadId: 'thread-1', message: 'Include empty-token edge cases in the scan.' }],
    mainAgent: {
      mode: 'deferred',
      message: 'After the scan result returns, decide whether to add a verification task.',
      dependsOnThreadIds: ['thread-1'],
    },
    notifyMainAgent: false,
  })

  assert.match(message ?? '', /主控搁置补充/)
  assert.match(message ?? '', /已向 1 个子任务 relay/)
  assert.match(message ?? '', /After the scan result returns/)
})
