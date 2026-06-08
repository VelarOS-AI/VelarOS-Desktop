/**
 * @test-meta
 * title: 调试请求过滤
 * summary: Renderer · 调试面板：IPC / 网络请求记录只绑定当前聊天会话的真实执行请求，不收启动恢复和诊断噪声。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { IpcChannel } from '@velaros/ipc'

import {
  extractDebugIpcSessionId,
  shouldRecordDebugIpcEvent,
} from '../../../renderer/src/hooks/debug/debugIpcTap'
import {
  getActiveDebugChatRequestSessionId,
  runInDebugChatRequestScope,
} from '../../../renderer/src/hooks/debug/debugChatRequestScope'

test('debug ipc tap records only chat execution requests with session ownership', () => {
  assert.equal(
    shouldRecordDebugIpcEvent(IpcChannel.Chat_Send, [{ sessionId: 'session-a' }]),
    true
  )
  assert.equal(
    shouldRecordDebugIpcEvent(IpcChannel.Execution_ProvideInput, [{ sessionId: 'session-a' }]),
    true
  )
  assert.equal(
    shouldRecordDebugIpcEvent(IpcChannel.Chat_LoadStartupSessionState, []),
    false
  )
  assert.equal(
    shouldRecordDebugIpcEvent(IpcChannel.Chat_GetContextRetrievalIndexDiagnostics, [
      { sessionId: 'session-a' },
    ]),
    false
  )
  assert.equal(
    shouldRecordDebugIpcEvent(IpcChannel.System_ListBackgroundTasks, [{ sessionId: 'session-a' }]),
    false
  )
  assert.equal(shouldRecordDebugIpcEvent(IpcChannel.Chat_Send, [{}]), false)
  assert.equal(extractDebugIpcSessionId([{ sessionId: 'session-a' }]), 'session-a')
})

test('debug chat request scope is active only while the chat runner is in flight', async () => {
  assert.equal(getActiveDebugChatRequestSessionId(), null)

  const seen = await runInDebugChatRequestScope('session-a', async () => {
    const during = getActiveDebugChatRequestSessionId()
    await Promise.resolve()
    return during
  })

  assert.equal(seen, 'session-a')
  assert.equal(getActiveDebugChatRequestSessionId(), null)
})
