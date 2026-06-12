/**
 * @test-meta
 * title: 浏览器用户活动协调器
 * summary: 主进程 · 基础设施浏览器基础设施：协调用户与模型同时操作浏览器时的暂停与摘要。
 * area: main
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { BrowserActivityCoordinator } from '@velaros/browser-runtime'

test('BrowserActivityCoordinator waits until user activity becomes idle', async () => {
  let now = 1_000
  const sleeps: number[] = []
  const phases: string[] = []
  const coordinator = new BrowserActivityCoordinator({
    idleWindowMs: 100,
    now: () => now,
    sleep: async (ms) => {
      sleeps.push(ms)
      now += ms
    },
    onWaitStateChange: (_sessionId, state) => phases.push(state),
  })

  coordinator.recordUserActivity({
    sessionId: 'session-1',
    kind: 'click',
    url: 'https://example.com/cart',
  })

  const result = await coordinator.waitForUserIdle('session-1')

  assert.equal(result.waited, true)
  assert.deepEqual(sleeps, [100])
  assert.deepEqual(phases, ['waiting', 'idle'])
})

test('BrowserActivityCoordinator suppresses page bridge events during model actions', async () => {
  let now = 2_000
  const coordinator = new BrowserActivityCoordinator({
    idleWindowMs: 100,
    now: () => now,
    sleep: async (ms) => {
      now += ms
    },
  })

  await coordinator.withModelAction('session-1', async () => {
    coordinator.recordUserActivity({
      sessionId: 'session-1',
      kind: 'click',
      url: 'https://example.com/from-model',
    })
  })

  const result = await coordinator.waitForUserIdle('session-1')

  assert.equal(result.waited, false)
  assert.equal(coordinator.consumeActivitySummary('session-1'), null)
})

test('BrowserActivityCoordinator consumes a bounded user activity summary once', () => {
  let now = 3_000
  const coordinator = new BrowserActivityCoordinator({
    now: () => now,
    maxSummaryItems: 2,
  })

  coordinator.recordUserActivity({ sessionId: 'session-1', kind: 'scroll', url: 'https://a.test' })
  now += 10
  coordinator.recordUserActivity({ sessionId: 'session-1', kind: 'input', url: 'https://a.test' })
  now += 10
  coordinator.recordUserActivity({
    sessionId: 'session-1',
    kind: 'navigation',
    url: 'https://a.test/checkout',
  })

  const summary = coordinator.consumeActivitySummary('session-1')

  assert.equal(summary?.itemCount, 3)
  assert.equal(summary?.items.length, 2)
  assert.match(summary?.text ?? '', /用户在浏览器中滚动页面/)
  assert.match(summary?.text ?? '', /用户在浏览器中导航到 https:\/\/a.test\/checkout/)
  assert.equal(coordinator.consumeActivitySummary('session-1'), null)
})
