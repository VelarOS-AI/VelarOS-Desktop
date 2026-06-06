/**
 * @test-meta
 * title: 聊天执行回退副作用
 * summary: 渲染层 · hooks：验证回退消息文件变更时的撤销顺序与去重规则。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { extractRollbackChangeIds } from '../../../renderer/src/hooks/chat/runtime/effects/chatExecutionRewindEffects'
import type { ChatMessage, ToolCallBlock } from '../../../shared/types'

interface TestFileChange {
  changeId: string
  path: string
  created: boolean
}

function createFileChanges(changeIds: string[]): TestFileChange[] {
  return changeIds.map((changeId) => ({
    changeId,
    path: `/repo/${changeId}.ts`,
    created: false,
  }))
}

function createToolBlock(toolCallId: string, fileChanges: TestFileChange[]): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId,
    toolName: 'write_file',
    args: {},
    result: {
      fileChanges,
    },
  }
}

function createMessage(id: string, blocks: ToolCallBlock[]): ChatMessage {
  return {
    id,
    role: 'assistant',
    blocks,
    timestamp: 1,
  }
}

test('rewind rollback change ids scan latest messages and descriptors first without mutating input', () => {
  const olderFileChanges = createFileChanges(['change-a', 'change-b'])
  const latestFileChanges = createFileChanges(['change-c', 'change-a'])
  const olderBlock = createToolBlock('older-tool', olderFileChanges)
  const latestBlock = createToolBlock('latest-tool', latestFileChanges)
  const messages = [
    createMessage('older', [olderBlock]),
    createMessage('latest', [latestBlock]),
  ]

  const changeIds = extractRollbackChangeIds(messages)

  assert.deepEqual(changeIds, ['change-a', 'change-c', 'change-b'])
  assert.deepEqual(messages.map((message) => message.id), ['older', 'latest'])
  assert.deepEqual(olderFileChanges.map((change) => change.changeId), ['change-a', 'change-b'])
})
