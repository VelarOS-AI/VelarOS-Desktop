/**
 * @test-meta
 * title: Solo turn wind-down
 * summary: 主进程 · 智能体：验证 SoloLoop 接近隐藏步数上限时的收尾提醒注入。
 * area: main
 */
import assert from 'node:assert/strict'

import type { ModelMessage } from 'ai'
import { test } from 'bun:test'

import { runSoloTurnWindDown } from '@velaros/agent-runtime'

function user(content: string): ModelMessage {
  return { role: 'user', content }
}

function logSink() {
  const logs: Array<{ message: string; payload: unknown }> = []
  return {
    logs,
    log: {
      warn: (message: string, payload: unknown) => {
        logs.push({ message, payload })
      },
    },
  }
}

test('runSoloTurnWindDown injects wind-down reminder at the soft cap', () => {
  const history: ModelMessage[] = [user('继续')]
  const { log, logs } = logSink()

  const result = runSoloTurnWindDown({
    turn: 148,
    hardCap: 150,
    history,
    windDownInjected: false,
    log,
  })

  assert.deepEqual(result, { windDownInjected: true, injected: true })
  assert.equal(history.length, 2)
  assert.match(String(history.at(-1)?.content), /接近内部步数上限/)
  assert.match(String(history.at(-1)?.content), /请立即停止调用工具/)
  assert.deepEqual(logs.at(-1), {
    message: 'solo loop approaching hidden turn cap; injected wind-down',
    payload: { turn: 148, hardCap: 150 },
  })
})

test('runSoloTurnWindDown stays idle before the soft cap', () => {
  const history: ModelMessage[] = [user('继续')]
  const { log, logs } = logSink()

  const result = runSoloTurnWindDown({
    turn: 147,
    hardCap: 150,
    history,
    windDownInjected: false,
    log,
  })

  assert.deepEqual(result, { windDownInjected: false, injected: false })
  assert.equal(history.length, 1)
  assert.deepEqual(logs, [])
})

test('runSoloTurnWindDown stays idle when turn cap is disabled', () => {
  const history: ModelMessage[] = [user('继续')]
  const { log, logs } = logSink()

  const result = runSoloTurnWindDown({
    turn: 1_000,
    hardCap: 150,
    history,
    windDownInjected: false,
    turnCapDisabled: true,
    log,
  })

  assert.deepEqual(result, { windDownInjected: false, injected: false })
  assert.equal(history.length, 1)
  assert.deepEqual(logs, [])
})

test('runSoloTurnWindDown does not inject the reminder twice', () => {
  const history: ModelMessage[] = [user('继续')]
  const { log, logs } = logSink()

  const result = runSoloTurnWindDown({
    turn: 149,
    hardCap: 150,
    history,
    windDownInjected: true,
    log,
  })

  assert.deepEqual(result, { windDownInjected: true, injected: false })
  assert.equal(history.length, 1)
  assert.deepEqual(logs, [])
})
