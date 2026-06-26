/**
 * @test-meta
 * title: 聊天追踪工具函数
 * summary: 渲染层 · 工具函数工具函数：聊天追踪的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatTraceEvent } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import { getLatestTraceTurnActivitySummary, getLiveTraceSummary } from '../../../renderer/src/utils/chat/chatTrace.utils'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatTraceUtilsSourcePath = resolve(
  TestDir,
  '../../../renderer/src/utils/chat/chatTrace.utils.ts'
)

let nextTimestamp = 1_000

function createTraceEvent(
  input: Partial<ChatTraceEvent> & Pick<ChatTraceEvent, 'kind'>
): ChatTraceEvent {
  return {
    id: `trace-${nextTimestamp}`,
    timestamp: nextTimestamp++,
    ...input,
  }
}

test('latest trace turn activity summary folds turn start and end into one completed summary', () => {
  const summary = getLatestTraceTurnActivitySummary(
    [
      createTraceEvent({ kind: 'turn-start', turn: 1 }),
      createTraceEvent({
        kind: 'tool-start',
        turn: 1,
        toolCallId: 'read-1',
        toolName: 'read_file',
        args: { path: 'src/main/index.ts' },
      }),
      createTraceEvent({
        kind: 'tool-finish',
        turn: 1,
        toolCallId: 'read-1',
        toolName: 'read_file',
        result: { path: 'src/main/index.ts' },
      }),
      createTraceEvent({
        kind: 'tool-start',
        turn: 1,
        toolCallId: 'command-1',
        toolName: 'run_command',
        args: { command: 'bun test' },
      }),
      createTraceEvent({
        kind: 'tool-finish',
        turn: 1,
        toolCallId: 'command-1',
        toolName: 'run_command',
        result: { exitCode: 0 },
      }),
      createTraceEvent({ kind: 'turn-end', turn: 1 }),
    ],
    'zh-CN'
  )

  assert.equal(summary?.title, '第 1 轮：已探索 1 个文件，运行 1 条命令')
  assert.equal(summary?.detail, '本轮已完成')
  assert.equal(summary?.tone, 'success')
})

test('latest trace turn activity summary describes a running tool without showing raw turn events', () => {
  const summary = getLatestTraceTurnActivitySummary(
    [
      createTraceEvent({ kind: 'turn-start', turn: 2 }),
      createTraceEvent({
        kind: 'tool-start',
        turn: 2,
        toolCallId: 'read-1',
        toolName: 'read_file',
        args: { path: '/Users/mac/VelarOS-Desktop/src/main/index.ts' },
      }),
    ],
    'en-US'
  )

  assert.equal(summary?.title, 'Turn 2: explored 1 file')
  assert.equal(summary?.detail, 'Preparing: Read file · …/src/main/index.ts')
  assert.equal(summary?.tone, 'running')
})

test('latest trace turn activity summary picks the latest running tool without reverse cloning', () => {
  const summary = getLatestTraceTurnActivitySummary(
    [
      createTraceEvent({ kind: 'turn-start', turn: 2 }),
      createTraceEvent({
        kind: 'tool-start',
        turn: 2,
        toolCallId: 'read-1',
        toolName: 'read_file',
        args: { path: 'src/main/index.ts' },
      }),
      createTraceEvent({
        kind: 'tool-start',
        turn: 2,
        toolCallId: 'command-1',
        toolName: 'run_command',
        args: { command: 'bun test' },
      }),
    ],
    'en-US'
  )
  const source = readFileSync(ChatTraceUtilsSourcePath, 'utf8')

  assert.equal(summary?.detail?.includes('bun test'), true)
  assert.equal(/\[\s*\.\.\.blocks\s*\]\.reverse\(\)\.find/u.test(source), false)
})

test('latest trace turn activity summary gives turn-only events useful wording', () => {
  const summary = getLatestTraceTurnActivitySummary(
    [createTraceEvent({ kind: 'turn-start', turn: 3 })],
    'zh-CN'
  )

  assert.equal(summary?.title, '第 3 轮：思考中')
  assert.equal(summary?.detail, undefined)
  assert.equal(summary?.title.includes('turn-start'), false)
})

test('live trace summary folds request assembly into preparing', () => {
  const contextReady = getLiveTraceSummary(
    [createTraceEvent({ kind: 'turn-context', turn: 1 })],
    'zh-CN'
  )
  const thinking = getLiveTraceSummary(
    [createTraceEvent({ kind: 'turn-start', turn: 1 })],
    'zh-CN'
  )

  assert.equal(contextReady, '准备中 · 第 1 轮')
  assert.equal(thinking, '思考中 · 第 1 轮')
})

test('latest trace turn activity summary starts from the newest run', () => {
  const summary = getLatestTraceTurnActivitySummary(
    [
      createTraceEvent({ kind: 'run-start', summary: 'older request' }),
      createTraceEvent({ kind: 'turn-start', turn: 1 }),
      createTraceEvent({
        kind: 'tool-start',
        turn: 1,
        toolCallId: 'command-1',
        toolName: 'run_command',
        args: { command: 'bun test' },
      }),
      createTraceEvent({
        kind: 'tool-finish',
        turn: 1,
        toolCallId: 'command-1',
        toolName: 'run_command',
        result: { exitCode: 0 },
      }),
      createTraceEvent({ kind: 'turn-end', turn: 1 }),
      createTraceEvent({ kind: 'run-start', summary: 'new request' }),
    ],
    'en-US'
  )

  assert.equal(summary?.turn, null)
  assert.equal(summary?.title, 'Current turn: received task: new request')
  assert.equal(summary?.detail, undefined)
})

test('latest trace turn activity summary finds the latest turn without reverse cloning', () => {
  const summary = getLatestTraceTurnActivitySummary(
    [
      createTraceEvent({ kind: 'turn-start', turn: 1 }),
      createTraceEvent({ kind: 'turn-end', turn: 1 }),
      createTraceEvent({ kind: 'turn-start', turn: 2 }),
    ],
    'en-US'
  )
  const source = readFileSync(ChatTraceUtilsSourcePath, 'utf8')

  assert.equal(summary?.turn, 2)
  assert.equal(/\[\s*\.\.\.trace\s*\]\.reverse\(\)/u.test(source), false)
})

test('live trace summary drops stale reconnect rows after runtime retries are cleared', () => {
  const trace: ChatTraceEvent[] = [
    createTraceEvent({ kind: 'turn-start', turn: 1 }),
    createTraceEvent({
      kind: 'tool-finish',
      turn: 1,
      toolCallId: 'read-1',
      toolName: 'read_file',
      result: { path: 'README.md' },
    }),
    createTraceEvent({ kind: 'reconnecting', turn: 1, summary: 'stream hiccup' }),
  ]

  const whileRetrying = getLiveTraceSummary(trace, 'zh-CN', undefined, 2)
  assert.equal(whileRetrying, 'stream hiccup')

  const afterResume = getLiveTraceSummary(trace, 'zh-CN', undefined, null)
  assert.equal(afterResume?.includes('完成'), true)
})
