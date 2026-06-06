/**
 * @test-meta
 * title: 聊天流事件应用器
 * summary: 渲染层 · 副作用桥：验证显示队列应用普通事件时不强制刷新正文。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatStreamEventApplicator } from '../../../renderer/src/hooks/chat/runtime/effects/ChatStreamEventApplicator'
import { createPendingStreamSessionState } from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingPendingState'
import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import type { ChatStreamEvent, StreamDonePayload } from '../../../shared/types'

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

test('immediate live stream events keep forcing pending text before terminal state', () => {
  let pendingDonePayload: Nullable<StreamDonePayload> = null
  const forcedFlushes: string[] = []
  const applicator = new ChatStreamEventApplicator({
    clearPendingStreamState: () => {},
    finalizePendingStop: () => {},
    flushPendingTextDelta: (sessionId, immediate) => {
      if (immediate) forcedFlushes.push(sessionId)
    },
    getPendingClientRequest: () => null,
    getPendingStreamState: () => ({
      ...createPendingStreamSessionState(),
      get pendingDonePayload() {
        return pendingDonePayload
      },
      set pendingDonePayload(value) {
        pendingDonePayload = value
      },
    }),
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

  assert.deepEqual(forcedFlushes, ['session-a'])
  assert.deepEqual(pendingDonePayload, {
    kind: 'done',
    message: 'done',
  })
})
