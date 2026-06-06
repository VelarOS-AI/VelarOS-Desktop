/**
 * @test-meta
 * title: 聊天流桥接
 * summary: 主进程 · 聊天：验证聊天流终态会收口 execution DVD 录制。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ChatStreamBridge } from '../../../main/chat/StreamBridge'

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  }),
})

function createFakeWindow() {
  return {
    id: 1,
    isDestroyed: () => false,
    webContents: {
      send: () => undefined,
    },
  } as any
}

test('ChatStreamBridge finalizes DVD recordings when execution state aborts', async () => {
  let finalizeCalls = 0
  const bridge = new ChatStreamBridge({
    window: createFakeWindow(),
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
})
