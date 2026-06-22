/**
 * @test-meta
 * title: 调试 trace external store 快照
 * summary: Renderer · useSyncExternalStore 订阅的 debug trace 快照在无 store 变更时保持引用稳定，且多订阅者不会重复 bump revision。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  readStableDebugTraceSnapshot,
  subscribeDebugTraceExternalStore,
} from '../../../renderer/src/hooks/debug/debugTraceExternalStore'
import {
  appendDebugIpcEntry,
  getDebugIpcEntries,
  getDebugTraceStoreRevision,
} from '../../../renderer/src/hooks/debug/debugTraceSessionStore'

test('debug trace external store keeps stable snapshot until store revision bumps', () => {
  const cache: {
    current: {
      scopeKey: string
      storeRevision: number
      snapshot: ReturnType<typeof getDebugIpcEntries>
    } | null
  } = { current: null }

  const first = readStableDebugTraceSnapshot(
    'session-stable',
    undefined,
    getDebugIpcEntries,
    cache
  )
  const second = readStableDebugTraceSnapshot(
    'session-stable',
    undefined,
    getDebugIpcEntries,
    cache
  )

  assert.equal(first, second)

  let notifyCount = 0
  const unsubscribe = subscribeDebugTraceExternalStore(() => {
    notifyCount += 1
  })

  appendDebugIpcEntry({
    id: 'ipc-stable-1',
    channel: 'chat:send',
    sessionId: 'session-stable',
    startedAt: 1,
    finishedAt: 2,
    durationMs: 1,
    ok: true,
  })

  assert.equal(notifyCount, 1)

  const third = readStableDebugTraceSnapshot(
    'session-stable',
    undefined,
    getDebugIpcEntries,
    cache
  )
  assert.notEqual(first, third)
  assert.equal(third.length, 1)

  unsubscribe()
})

test('debug trace external store caches per session id', () => {
  const cache: {
    current: {
      scopeKey: string
      storeRevision: number
      snapshot: ReturnType<typeof getDebugIpcEntries>
    } | null
  } = { current: null }

  const sessionA = readStableDebugTraceSnapshot(
    'session-a-cache',
    undefined,
    getDebugIpcEntries,
    cache
  )
  const sessionB = readStableDebugTraceSnapshot(
    'session-b-cache',
    undefined,
    getDebugIpcEntries,
    cache
  )

  assert.notEqual(sessionA, sessionB)
})

test('debug trace external store caches per workspace context id', () => {
  const cache: {
    current: {
      scopeKey: string
      storeRevision: number
      snapshot: ReturnType<typeof getDebugIpcEntries>
    } | null
  } = { current: null }

  const contextA = readStableDebugTraceSnapshot(
    'session-context-cache',
    'ctx-a',
    getDebugIpcEntries,
    cache
  )
  const contextB = readStableDebugTraceSnapshot(
    'session-context-cache',
    'ctx-b',
    getDebugIpcEntries,
    cache
  )

  assert.notEqual(contextA, contextB)
})

test('debug trace store revision bumps once per emit with multiple external subscribers', () => {
  const revisionBefore = getDebugTraceStoreRevision()

  const unsubscribeA = subscribeDebugTraceExternalStore(() => {})
  const unsubscribeB = subscribeDebugTraceExternalStore(() => {})

  appendDebugIpcEntry({
    id: 'ipc-multi-subscriber',
    channel: 'chat:send',
    sessionId: 'session-multi-subscriber',
    startedAt: 1,
    finishedAt: 2,
    durationMs: 1,
    ok: true,
  })

  assert.equal(getDebugTraceStoreRevision(), revisionBefore + 1)

  unsubscribeA()
  unsubscribeB()
})
