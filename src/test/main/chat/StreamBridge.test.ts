/**
 * @test-meta
 * title: 聊天流桥接
 * summary: 主进程 · 聊天：验证聊天流终态会收口 execution DVD 录制。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import { ChatStreamBridge } from '../../../main/chat/StreamBridge'
import type { ChatStreamEventEnvelope } from '../../../shared/types'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

function createFakeWindow(sentEvents: ChatStreamEventEnvelope[] = []) {
  return {
    id: 1,
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        if (channel === IpcChannel.Chat_StreamEvent) {
          sentEvents.push(payload as ChatStreamEventEnvelope)
        }
      },
    },
  } as any
}

test('ChatStreamBridge materializes execution state aborts with an end marker', async () => {
  let finalizeCalls = 0
  const sentEvents: ChatStreamEventEnvelope[] = []
  const bridge = new ChatStreamBridge({
    window: createFakeWindow(sentEvents),
    sourceSessionId: 'session-1',
    triggerMessageId: 'message-1',
    dvdStore: {
      startRecording: () => ({
        appendDelta: () => undefined,
        appendEvent: () => undefined,
        finalize: async () => {
          finalizeCalls += 1
          return null
        },
      }),
    },
  })

  bridge.handleExecutionState({
    kind: 'aborted',
    message: '用户停止了运行。',
    executionId: 'execution-1',
  })
  await Promise.resolve()

  assert.equal(finalizeCalls, 1)
  assert.deepEqual(
    sentEvents.map((envelope) => envelope.event.type),
    ['state', 'end']
  )
  assert.deepEqual(sentEvents[0]?.event, {
    type: 'state',
    payload: {
      kind: 'aborted',
      message: '用户停止了运行。',
      executionId: 'execution-1',
    },
  })
})
