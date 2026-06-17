/**
 * @test-meta
 * title: 聊天流桥接
 * summary: 主进程 · 聊天：验证聊天流终态会发送 abort/end 事件。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatStreamEventEnvelope } from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { ChatStreamBridge } from '../../../main/chat/StreamBridge'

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
  const sentEvents: ChatStreamEventEnvelope[] = []
  const bridge = new ChatStreamBridge({
    window: createFakeWindow(sentEvents),
    sourceSessionId: 'session-1',
  })

  bridge.handleExecutionState({
    kind: 'aborted',
    message: '用户停止了运行。',
    executionId: 'execution-1',
  })
  await Promise.resolve()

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
