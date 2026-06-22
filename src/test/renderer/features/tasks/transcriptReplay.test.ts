/**
 * @test-meta
 * title: 定时任务 transcript 回放适配
 * summary: 渲染层 · tasks：把单文件运行 transcript 适配成聊天 user/assistant 消息的纯逻辑。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import type { ScheduledTaskRunTranscript } from '@velaros/core/types'

import { transcriptToReplayMessages } from '../../../../renderer/src/features/tasks/models/transcriptReplay'

const ScheduledTaskRunHistorySourcePath = resolve(
  import.meta.dirname,
  '../../../../renderer/src/features/tasks/components/ScheduledTaskRunHistory.tsx'
)

function makeTranscript(
  overrides: Partial<ScheduledTaskRunTranscript> = {}
): ScheduledTaskRunTranscript {
  return {
    version: 1,
    runId: 'run-1',
    taskId: 'task-1',
    taskName: '巡检',
    prompt: '检查仓库状态',
    startedAt: 1000,
    finishedAt: 2000,
    status: 'success',
    detail: null,
    blocks: [],
    ...overrides,
  }
}

test('maps text/thinking/tool transcript blocks through the replay adapter', () => {
  const { assistantMessage } = transcriptToReplayMessages(
    makeTranscript({
      blocks: [
        { kind: 'text', text: 'hello' },
        { kind: 'text', text: '   ' },
        { kind: 'thinking', text: 'pondering' },
        { kind: 'tool', toolCallId: 't1', toolName: 'read_file', args: { path: 'a' }, result: '{}' },
      ],
    })
  )
  const blocks = assistantMessage?.blocks ?? []

  assert.equal(blocks.length, 3)
  assert.deepEqual(blocks[0], { type: 'text', text: 'hello' })
  assert.deepEqual(blocks[1], { type: 'thinking', text: 'pondering' })
  const tool = blocks[2]
  assert.equal(tool?.type, 'tool-call')
  if (tool?.type === 'tool-call') {
    assert.equal(tool.toolName, 'read_file')
    assert.equal(tool.result, '{}')
    assert.equal(tool.serializedResult, '{}')
    assert.equal(tool.isRunning, false)
  }
})

test('maps a tool error onto the tool-call block', () => {
  const { assistantMessage } = transcriptToReplayMessages(
    makeTranscript({
      blocks: [{ kind: 'tool', toolCallId: 't1', toolName: 'run', args: {}, error: 'boom' }],
    })
  )
  const [tool] = assistantMessage?.blocks ?? []

  assert.equal(tool?.type, 'tool-call')
  if (tool?.type === 'tool-call') assert.equal(tool.error, 'boom')
})

test('builds a user prompt message and an assistant execution message', () => {
  const { userMessage, assistantMessage } = transcriptToReplayMessages(
    makeTranscript({ blocks: [{ kind: 'text', text: 'done' }] })
  )
  assert.equal(userMessage.role, 'user')
  assert.deepEqual(userMessage.blocks, [{ type: 'text', text: '检查仓库状态' }])
  assert.equal(userMessage.timestamp, 1000)
  assert.ok(assistantMessage)
  assert.equal(assistantMessage?.role, 'assistant')
  assert.equal(assistantMessage?.timestamp, 2000)
  assert.equal(assistantMessage?.blocks.length, 1)
})

test('returns a null assistant message when there is no renderable content', () => {
  const { userMessage, assistantMessage } = transcriptToReplayMessages(
    makeTranscript({ blocks: [], status: 'skipped', detail: 'no model' })
  )
  assert.ok(userMessage)
  assert.equal(assistantMessage, null)
})

test('scheduled task replay uses the shared chat transcript renderer', () => {
  const source = readFileSync(ScheduledTaskRunHistorySourcePath, 'utf8')

  assert.match(
    source,
    /import \{ ChatTranscript \} from '@components\/chat\/conversation\/layout\/ChatTranscript'/u
  )
  assert.match(source, /<ChatTranscript/u)
  assert.doesNotMatch(source, /from '@components\/chat\/conversation\/bubbles\/AssistantMessageBubble'/u)
  assert.doesNotMatch(source, /from '@components\/chat\/conversation\/bubbles\/UserMessageBubble'/u)
})
