/**
 * @test-meta
 * title: SubAgentRunPlanner
 * summary: 验证子 Agent 派发 trivial 任务检测与类型建议。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { preCheckSubAgentDispatch, suggestSubAgentType } from '@velaros/agent-runtime'

test('preCheckSubAgentDispatch blocks trivial single-file read prompts', () => {
  const result = preCheckSubAgentDispatch({
    prompt: 'read file src/foo.ts',
    subagent_type: 'explore',
  })

  assert.equal(result.allow, false)
  assert.ok(result.reason?.includes('过窄'))
  assert.equal(result.suggestedAction, 'main-agent-direct')
})

test('preCheckSubAgentDispatch allows substantive exploration prompts', () => {
  const result = preCheckSubAgentDispatch({
    prompt: 'Inspect the auth module, summarize login flow, key files, and risks.',
    subagent_type: 'explore',
  })

  assert.equal(result.allow, true)
})

test('suggestSubAgentType maps common intents', () => {
  assert.equal(suggestSubAgentType('run tests and verify lint'), 'verify')
  assert.equal(suggestSubAgentType('edit the login handler'), 'edit')
  assert.equal(suggestSubAgentType('explore the auth directory'), 'explore')
  assert.equal(suggestSubAgentType('open browser and click submit'), 'browser')
  assert.equal(suggestSubAgentType('create a PowerPoint deck and export office artifacts'), 'office')
  assert.equal(suggestSubAgentType('generate and run a reusable browser recipe'), 'recipe')
  assert.equal(suggestSubAgentType('search and consolidate durable memories'), 'memory')
})
