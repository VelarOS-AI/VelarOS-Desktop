/**
 * @test-meta
 * title: 计时作用域钩子
 * summary: 渲染层 · 钩子钩子：验证热更新期间计时作用域不会被旧清理误释放。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  createTimerScopeLifecycleState,
  markTimerScopeCommitted,
  prepareTimerScopeRender,
} from '../../../renderer/src/hooks/ui/timerScopeLifecycle'

function flushDeferred(disposals: Array<() => void>): void {
  for (const disposal of disposals.splice(0)) {
    disposal()
  }
}

test('timer scope lifecycle keeps a refreshed scope active after stale cleanup', () => {
  const deferredDisposals: Array<() => void> = []
  const state = createTimerScopeLifecycleState()
  const scheduleDisposal = (disposal: () => void): void => {
    deferredDisposals.push(disposal)
  }

  const firstScope = prepareTimerScopeRender(state, 'useDisclosurePresence')
  const cleanupFirstCommit = markTimerScopeCommitted(state, firstScope, scheduleDisposal)

  const refreshedScope = prepareTimerScopeRender(state, 'useDisclosurePresence')
  assert.equal(refreshedScope, firstScope)

  cleanupFirstCommit()
  const cleanupRefreshedCommit = markTimerScopeCommitted(
    state,
    refreshedScope,
    scheduleDisposal
  )
  flushDeferred(deferredDisposals)

  assert.equal(refreshedScope.isDisposed, false)
  assert.doesNotThrow(() => {
    refreshedScope.after(0, () => {})
  })

  cleanupRefreshedCommit()
  flushDeferred(deferredDisposals)

  assert.equal(refreshedScope.isDisposed, true)
})

test('timer scope lifecycle ignores cleanup when an effect recommits without rerendering', () => {
  const deferredDisposals: Array<() => void> = []
  const state = createTimerScopeLifecycleState()
  const scheduleDisposal = (disposal: () => void): void => {
    deferredDisposals.push(disposal)
  }

  const scope = prepareTimerScopeRender(state, 'StrictEffectsScope')
  const cleanupFirstCommit = markTimerScopeCommitted(state, scope, scheduleDisposal)

  cleanupFirstCommit()
  const cleanupSecondCommit = markTimerScopeCommitted(state, scope, scheduleDisposal)
  flushDeferred(deferredDisposals)

  assert.equal(scope.isDisposed, false)

  cleanupSecondCommit()
  flushDeferred(deferredDisposals)

  assert.equal(scope.isDisposed, true)
})
