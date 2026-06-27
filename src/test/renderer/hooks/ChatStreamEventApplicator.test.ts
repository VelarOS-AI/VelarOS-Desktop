/**
 * @test-meta
 * title: 聊天流事件应用器
 * summary: 渲染层 · 副作用桥：验证显示队列应用普通事件时不强制刷新正文。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatStreamEvent } from '@velaros/core/types'

import { ChatStreamEventApplicator } from '../../../renderer/src/hooks/chat/runtime/effects/ChatStreamEventApplicator'
import { createPendingStreamSessionState } from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingPendingState'
import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

function createToolEvent(toolCallId: string): ChatStreamEvent {
  return {
    type: 'tool-call',
    payload: {
      toolCallId,
      toolName: 'read_file',
      args: { path: 'src/app.ts' },
    },
  }
}

test('deferred live stream events do not force pending text to flush', () => {
  let session: ChatSession = {
    ...createSession('session-a', 1),
    isStreaming: true,
    runtime: {
      ...createSession('session-a', 1).runtime,
      status: 'running',
    },
  }
  const forcedFlushes: string[] = []
  const applicator = new ChatStreamEventApplicator({
    clearPendingStreamState: () => {},
    finalizePendingStop: () => {},
    flushPendingTextDelta: (sessionId, immediate) => {
      if (immediate) forcedFlushes.push(sessionId)
    },
    getPendingClientRequest: () => null,
    getPendingStreamState: () => createPendingStreamSessionState(),
    isSessionStreaming: () => true,
    locale: 'zh-CN',
    markSessionStreaming: () => {},
    setPendingClientRequest: () => {},
    updateSession: (_sessionId, updater) => {
      session = updater(session)
    },
  })

  applicator.applyDeferredLive('session-a', createToolEvent('tool-1'))

  assert.deepEqual(forcedFlushes, [])
  assert.deepEqual(
    session.messages.last?.blocks.map((block) => block.type),
    ['tool-call']
  )
})

test('backend done waits for transport end before finalizing a live stream', () => {
  const pending = createPendingStreamSessionState()
  const forcedFlushes: string[] = []
  const finalizedStops: string[] = []
  const applicator = new ChatStreamEventApplicator({
    clearPendingStreamState: () => {},
    finalizePendingStop: (sessionId) => {
      finalizedStops.push(sessionId)
    },
    flushPendingTextDelta: (sessionId, immediate) => {
      if (immediate) forcedFlushes.push(sessionId)
    },
    getPendingClientRequest: () => null,
    getPendingStreamState: () => pending,
    isSessionStreaming: () => true,
    locale: 'zh-CN',
    markSessionStreaming: () => {},
    setPendingClientRequest: () => {},
    updateSession: () => {},
  })

  applicator.applyLive('session-a', {
    type: 'state',
    payload: {
      kind: 'done',
      message: 'done',
    },
  })

  assert.deepEqual(forcedFlushes, [])
  assert.deepEqual(finalizedStops, [])
  assert.deepEqual(pending.pendingDonePayload, {
    kind: 'done',
    message: 'done',
  })
  assert.equal(pending.pendingStreamEnd, false)

  applicator.applyLive('session-a', { type: 'end' })

  assert.deepEqual(forcedFlushes, ['session-a'])
  assert.equal(pending.pendingStreamEnd, true)
  assert.deepEqual(finalizedStops, ['session-a'])
})
