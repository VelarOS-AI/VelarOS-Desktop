/**
 * @test-meta
 * title: Solo runtime guidance
 * summary: 主进程 · 智能体：验证运行中用户引导消息的消费、忽略和日志行为。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { consumeSoloRuntimeGuidance } from '@velaros/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

function assistant(content: string): ModelMessage {
  return { role: 'assistant', content }
}

function logSink() {
  const logs: Array<{ level: 'info' | 'warn'; message: string; payload: unknown }> = []
  return {
    logs,
    log: {
      info: (message: string, payload: unknown) => {
        logs.push({ level: 'info', message, payload })
      },
      warn: (message: string, payload: unknown) => {
        logs.push({ level: 'warn', message, payload })
      },
    },
  }
}

test('consumeSoloRuntimeGuidance appends user guidance to history', async () => {
  const history: ModelMessage[] = [user('先看代码')]
  const { log, logs } = logSink()
  const guidance = user('补充：也检查边界条件')

  const result = await consumeSoloRuntimeGuidance({
    turn: 4,
    phase: 'turn-start',
    history,
    consumeGuidance: async () => guidance,
    log,
  })

  assert.deepEqual(result, { consumed: true, reason: 'user-guidance' })
  assert.equal(history.at(-1), guidance)
  assert.deepEqual(logs.at(-1), {
    level: 'info',
    message: 'runtime guidance consumed',
    payload: { turn: 4, phase: 'turn-start' },
  })
})

test('consumeSoloRuntimeGuidance ignores non-user guidance', async () => {
  const history: ModelMessage[] = [user('继续')]
  const { log, logs } = logSink()

  const result = await consumeSoloRuntimeGuidance({
    turn: 5,
    phase: 'before-complete',
    history,
    consumeGuidance: async () => assistant('不应作为 guidance'),
    log,
  })

  assert.deepEqual(result, { consumed: false, reason: 'non-user-message' })
  assert.equal(history.length, 1)
  assert.deepEqual(logs.at(-1), {
    level: 'warn',
    message: 'ignored non-user runtime guidance message',
    payload: { turn: 5, phase: 'before-complete' },
  })
})

test('consumeSoloRuntimeGuidance stays idle without guidance', async () => {
  const history: ModelMessage[] = [user('继续')]
  const { log, logs } = logSink()

  const result = await consumeSoloRuntimeGuidance({
    turn: 6,
    phase: 'turn-start',
    history,
    consumeGuidance: async () => null,
    log,
  })

  assert.deepEqual(result, { consumed: false, reason: 'none' })
  assert.equal(history.length, 1)
  assert.deepEqual(logs, [])
})
