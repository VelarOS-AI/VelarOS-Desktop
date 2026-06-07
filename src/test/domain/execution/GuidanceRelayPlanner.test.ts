/**
 * @test-meta
 * title: Guidance relay planner
 * summary: 领域 · 执行：验证主控 relay 规划解析与主线程消息生成。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  extractGuidanceUserText,
  filterValidGuidanceRelays,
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
