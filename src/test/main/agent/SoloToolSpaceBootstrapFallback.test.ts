/**
 * @test-meta
 * title: Solo tool-space bootstrap fallback
 * summary: 主进程 · 智能体：验证强制工具侦察被模型忽略后的内部续跑补救。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { runSoloToolSpaceBootstrapFallback } from '@velaros/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

function logSink() {
  const logs: Array<{ message: string; payload: unknown }> = []
  return {
    logs,
    log: {
      debug: (message: string, payload: unknown) => {
        logs.push({ message, payload })
      },
    },
  }
}

test('runSoloToolSpaceBootstrapFallback injects retry reminder when forced discovery was ignored', () => {
  const history: ModelMessage[] = [user('去读代码')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = runSoloToolSpaceBootstrapFallback({
    turn: 3,
    history,
    bootstrapToolChoice: { type: 'tool', toolName: 'tool_find' },
    internalReminders: [
      {
        id: 'tool-space-bootstrap-before-model',
        text: '本轮必须先调用 tool_find。',
      },
    ],
    ignoredToolChoice: { enabled: true, maxRetries: 1 },
    getBootstrapState: () => ({
      lastDecisionFingerprint: 'discover:tool_find:read',
      forcedDiscoveryCount: 1,
    }),
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.deepEqual(result, { status: 'continue', reason: 'ignored-tool-choice' })
  assert.equal(history.length, 2)
  assert.match(String(history.at(-1)?.content), /上一轮未执行必需的工具空间侦察/)
  assert.match(String(history.at(-1)?.content), /本轮必须先调用 tool_find/)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 3 }])
  assert.deepEqual(logs.at(-1), {
    message: 'turn continued by tool-space bootstrap fallback',
    payload: { turn: 3 },
  })
})

test('runSoloToolSpaceBootstrapFallback stays idle when retry is unavailable', () => {
  const history: ModelMessage[] = [user('继续')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = runSoloToolSpaceBootstrapFallback({
    turn: 4,
    history,
    bootstrapToolChoice: { type: 'tool', toolName: 'tool_find' },
    internalReminders: [
      {
        id: 'tool-space-bootstrap-before-model',
        text: '本轮必须先调用 tool_find。',
      },
    ],
    ignoredToolChoice: { enabled: true, maxRetries: 1 },
    getBootstrapState: () => ({
      lastDecisionFingerprint: 'discover:tool_find:read',
      forcedDiscoveryCount: 2,
    }),
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.deepEqual(result, { status: 'idle' })
  assert.equal(history.length, 1)
  assert.deepEqual(emitted, [])
  assert.deepEqual(logs, [])
})
