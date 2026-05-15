import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { formatChatErrorMessage } from '../../../renderer/src/hooks/chat/state/session/chatSessionMessageState'
import { AppError } from '../../../shared/error'

import '../../../shared/extensions'

test('formatChatErrorMessage describes undici terminated socket failures as connection drops', () => {
  assert.equal(
    formatChatErrorMessage(new AppError('UND_ERR_SOCKET', 'terminated'), 'zh-CN'),
    '连接中断，已重试但仍未恢复。请检查网络或稍后再试。'
  )
})

test('formatChatErrorMessage keeps explicit execution aborts as terminated runs', () => {
  assert.equal(
    formatChatErrorMessage(new AppError('EXECUTION_ABORTED', 'terminated'), 'zh-CN'),
    '运行被终止'
  )
})
