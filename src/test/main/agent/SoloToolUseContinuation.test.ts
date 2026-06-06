/**
 * @test-meta
 * title: Solo tool-use continuation
 * summary: 主进程 · 智能体：验证 SoloLoop 工具调用后的续轮、工具空间状态和隐藏步数熔断编排。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import {
  runSoloToolUseContinuation,
  type ToolSpaceBootstrapState,
} from '@velaros/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

function logSink() {
  const logs: Array<{ level: 'debug' | 'warn'; message: string; payload: unknown }> = []
  return {
    logs,
    log: {
      debug: (message: string, payload: unknown) => {
        logs.push({ level: 'debug', message, payload })
      },
      warn: (message: string, payload: unknown) => {
        logs.push({ level: 'warn', message, payload })
      },
    },
  }
}

test('runSoloToolUseContinuation marks bootstrap discovery and continues after tool results', async () => {
  const history: ModelMessage[] = [user('去读代码')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()
  const executor = { id: 'executor-1' }
  let bootstrapState: ToolSpaceBootstrapState = {
    lastDecisionFingerprint: 'discover:tool_find:read',
    forcedDiscoveryCount: 1,
  }
  let appendCalls = 0

  const result = await runSoloToolUseContinuation({
    turn: 2,
    history,
    executor,
    bootstrapToolChoice: { type: 'tool', toolName: 'tool_find' },
    getBootstrapState: () => bootstrapState,
    setBootstrapState: (state) => {
      bootstrapState = state
    },
    appendToolResultsToHistory: async (targetHistory, inputExecutor) => {
      appendCalls += 1
      assert.equal(targetHistory, history)
      assert.equal(inputExecutor, executor)
      targetHistory.push({ role: 'assistant', content: 'tool result' })
    },
    autoVerificationMode: 'quick',
    toolContext: {},
    tickLoopReminders: async () => ['after tool reminder'],
    windDownInjected: false,
    postWindDownTurns: 0,
    hardCap: 150,
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.deepEqual(result, { status: 'continue', postWindDownTurns: 0 })
  assert.equal(appendCalls, 1)
  assert.equal(bootstrapState.forcedDiscoveryCount, 2)
  assert.match(String(history.at(-1)?.content), /after tool reminder/)
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 2 }])
  assert.equal(logs.at(-1)?.message, 'turn end')
})

test('runSoloToolUseContinuation completes when wind-down margin is exhausted', async () => {
  const history: ModelMessage[] = [user('继续')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await runSoloToolUseContinuation({
    turn: 149,
    history,
    executor: {},
    bootstrapToolChoice: null,
    getBootstrapState: () => ({}),
    setBootstrapState: () => {
      throw new Error('bootstrap state should not change')
    },
    appendToolResultsToHistory: async () => {
      history.push({ role: 'assistant', content: 'tool result' })
    },
    autoVerificationMode: 'off',
    toolContext: {},
    tickLoopReminders: async () => [],
    windDownInjected: true,
    postWindDownTurns: 1,
    hardCap: 150,
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.deepEqual(result, {
    status: 'completed',
    reason: 'wind-down-cap',
    postWindDownTurns: 2,
  })
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 149 }])
  assert.equal(logs.at(-1)?.message, 'solo loop hit hidden turn cap; forcing stop')
})

test('runSoloToolUseContinuation ignores wind-down margin when turn cap is disabled', async () => {
  const history: ModelMessage[] = [user('继续')]
  const emitted: unknown[] = []
  const { log, logs } = logSink()

  const result = await runSoloToolUseContinuation({
    turn: 1_000,
    history,
    executor: {},
    bootstrapToolChoice: null,
    getBootstrapState: () => ({}),
    setBootstrapState: () => {
      throw new Error('bootstrap state should not change')
    },
    appendToolResultsToHistory: async () => {
      history.push({ role: 'assistant', content: 'tool result' })
    },
    autoVerificationMode: 'off',
    toolContext: {},
    tickLoopReminders: async () => [],
    windDownInjected: true,
    postWindDownTurns: 99,
    hardCap: 150,
    turnCapDisabled: true,
    events: { emitRuntime: (payload) => emitted.push(payload) },
    log,
  })

  assert.deepEqual(result, { status: 'continue', postWindDownTurns: 99 })
  assert.deepEqual(emitted, [{ kind: 'turn-end', turn: 1_000 }])
  assert.equal(logs.at(-1)?.message, 'turn end')
})
