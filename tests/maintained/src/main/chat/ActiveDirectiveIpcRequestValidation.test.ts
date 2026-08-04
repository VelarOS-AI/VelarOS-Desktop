import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { IpcChannel } from '@velaros/ipc'

import { validateIpcRequestArgs } from '../../../../../apps/desktop/src/main/ipc/RequestValidation'

const SessionId = 'active-directive-session'

void describe('工作区记账本 IPC 请求校验', () => {
  void test('列表只允许读取明确工作区', () => {
    assert.throws(
      () => validateIpcRequestArgs(IpcChannel.Chat_ListActiveDirectives, [{}] as never),
      /Invalid IPC request payload/
    )
    assert.doesNotThrow(() =>
      validateIpcRequestArgs(IpcChannel.Chat_ListActiveDirectives, [
        { sessionId: SessionId },
      ] as never)
    )
  })

  void test('用户移除入口必须指定少量确切 directive id', () => {
    assert.throws(
      () =>
        validateIpcRequestArgs(IpcChannel.Chat_ArchiveActiveDirective, [
          { sessionId: SessionId, ids: [] },
        ] as never),
      /Invalid IPC request payload/
    )
    assert.throws(
      () =>
        validateIpcRequestArgs(IpcChannel.Chat_ArchiveActiveDirective, [
          { sessionId: SessionId, ids: Array.from({ length: 9 }, (_, index) => `${index}`) },
        ] as never),
      /Invalid IPC request payload/
    )
    assert.doesNotThrow(() =>
      validateIpcRequestArgs(IpcChannel.Chat_ArchiveActiveDirective, [
        { sessionId: SessionId, ids: ['directive-1'] },
      ] as never)
    )
  })
})
