/**
 * @test-meta
 * title: 调试 trace 会话存储
 * summary: Renderer · 调试面板：IPC / 网络 trace 按 session 保留并支持持久化快照导出。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  appendDebugIpcEntry,
  appendDebugNetworkEntry,
  exportDebugTraceStoreForSession,
  hydrateDebugTraceStoreFromSession,
} from '../../../renderer/src/hooks/debug/debugTraceSessionStore'

test('debug trace store keeps ipc and network entries per session', () => {
  appendDebugNetworkEntry({
    sessionId: 'session-a',
    method: 'POST',
    url: 'https://example.test/v1/chat',
    pathname: '/v1/chat',
    searchParams: {},
    status: 200,
    statusText: 'OK',
    durationMs: 12,
    startedAt: 100,
    finishedAt: 112,
    timestamp: 100,
    error: null,
    requestHeaders: {},
    requestBody: '{"prompt":"hi"}',
    requestBodyTruncated: false,
    responseHeaders: {},
    responseBody: '{"ok":true}',
    responseBodyTruncated: false,
    responseContentType: 'application/json',
    responseSizeBytes: 11,
  })

  appendDebugIpcEntry({
    id: 'ipc-1',
    channel: 'chat:send',
    sessionId: 'session-a',
    startedAt: 200,
    finishedAt: 220,
    durationMs: 20,
    ok: true,
  })

  const exported = exportDebugTraceStoreForSession('session-a')
  assert.equal(exported.network.length, 1)
  assert.equal(exported.ipc.length, 1)
  assert.equal(exported.network[0]?.url, 'https://example.test/v1/chat')
})

test('debug trace store hydrates from persisted session snapshot', () => {
  hydrateDebugTraceStoreFromSession({
    id: 'session-b',
    debugNetworkTrace: [
      {
        id: 'network-1',
        sessionId: 'session-b',
        method: 'GET',
        url: 'https://example.test/health',
        pathname: '/health',
        searchParams: {},
        status: 200,
        statusText: 'OK',
        durationMs: 3,
        startedAt: 1,
        finishedAt: 4,
        timestamp: 1,
        error: null,
        requestHeaders: {},
        requestBody: null,
        requestBodyTruncated: false,
        responseHeaders: {},
        responseBody: 'ok',
        responseBodyTruncated: false,
        responseContentType: 'text/plain',
        responseSizeBytes: 2,
      },
    ],
    debugIpcTrace: [
      {
        id: 'ipc-2',
        channel: 'chat:abort',
        sessionId: 'session-b',
        startedAt: 5,
        finishedAt: 6,
        durationMs: 1,
        ok: true,
      },
    ],
  })

  const exported = exportDebugTraceStoreForSession('session-b')
  assert.equal(exported.network.length, 1)
  assert.equal(exported.ipc.length, 1)
  assert.equal(exported.ipc[0]?.channel, 'chat:abort')
})
