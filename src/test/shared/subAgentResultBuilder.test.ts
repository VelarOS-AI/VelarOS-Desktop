/**
 * @test-meta
 * title: Sub-agent result builder
 * summary: 验证结构化 SubAgentTaskResult 构建与 tool 回传格式。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildSubAgentTaskResult,
  formatSubAgentToolResult,
  parseSubAgentToolResult,
} from '@velaros/agent-runtime'

test('buildSubAgentTaskResult includes artifacts from coding snapshot', () => {
  const result = buildSubAgentTaskResult({
    threadId: 'subagent:abc',
    text: 'Updated auth module.',
    status: 'completed',
    codingSnapshot: {
      modifiedPaths: ['src/auth.ts'],
      hasWorkspaceEdits: true,
      hasWorkspaceInspection: false,
      needsChangeInspection: false,
      needsVerificationCommand: false,
      reminderIssuedForCurrentEdits: false,
      latestVerificationStatus: 'passed',
      activeVerificationFailure: null,
    },
  })

  assert.equal(result.thread_id, 'subagent:abc')
  assert.equal(result.summary, 'Updated auth module.')
  assert.deepEqual(result.artifacts?.changed_paths, ['src/auth.ts'])
})

test('format and parse SubAgent tool result round-trip', () => {
  const result = buildSubAgentTaskResult({
    threadId: 'subagent:xyz',
    text: 'done',
    status: 'running',
  })
  const formatted = formatSubAgentToolResult(result)
  assert.match(formatted, /done/)
  assert.match(formatted, /<subagent-result/)
  const parsed = parseSubAgentToolResult(formatted)
  assert.equal(parsed?.thread_id, 'subagent:xyz')
  assert.equal(parsed?.status, 'running')
})
