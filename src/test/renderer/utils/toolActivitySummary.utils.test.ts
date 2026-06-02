/**
 * @test-meta
 * title: 活动摘要工具函数
 * summary: 渲染层 · 工具函数工具函数：活动摘要的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { getToolActivityGroupSummary } from '../../../renderer/src/utils/tool/toolActivitySummary.utils'
import type { ToolCallBlock } from '../../../shared/types'

function createToolBlock(
  input: Partial<ToolCallBlock> & Pick<ToolCallBlock, 'toolName'>
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: input.toolCallId ?? input.toolName,
    toolName: input.toolName,
    args: input.args ?? {},
    result: input.result,
    error: input.error,
    isRunning: input.isRunning,
  }
}

test('tool activity summaries combine edited files, searches, and commands', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({
        toolName: 'velaros_workspace_apply_edit',
        result: {
          status: 'applied',
          transactionId: 'tx-1',
          changedFiles: ['src/a.ts', 'src/b.ts'],
          newRevisions: {},
        },
      }),
      createToolBlock({ toolName: 'search_in_files', args: { query: 'MessageBubble' } }),
      createToolBlock({ toolName: 'run_command', args: { command: 'bun test' } }),
      createToolBlock({ toolName: 'run_command', args: { command: 'bun run typecheck' } }),
      createToolBlock({ toolName: 'run_command', args: { command: 'bun run build' } }),
    ],
    'zh-CN'
  )

  assert.equal(summary, '已编辑 2 个文件，进行了 1 次搜索，运行 3 条命令')
})

test('tool activity summaries dedupe explored files', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({ toolName: 'read_file', args: { path: 'src/a.ts' } }),
      createToolBlock({ toolName: 'read_files', args: { paths: ['src/a.ts', 'src/b.ts'] } }),
      createToolBlock({ toolName: 'run_command', args: { command: 'bun test' } }),
    ],
    'en-US'
  )

  assert.equal(summary, 'explored 2 files, ran 1 command')
})

test('tool activity summaries collect workspace read paths from paths args', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({
        toolName: 'velaros_workspace_read',
        args: { paths: ['src/a.ts', 'src/b.ts'], maxChars: 20_000 },
      }),
    ],
    'en-US'
  )

  assert.equal(summary, 'explored 2 files')
})

test('tool activity summaries name completed user interactions', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({ toolName: 'show_user_action_cards', args: { question: 'Which option?' } }),
      createToolBlock({ toolName: 'request_confirmation', args: { message: 'Proceed?' } }),
    ],
    'zh-CN'
  )

  assert.equal(summary, '询问用户 1 次，请求确认 1 次')
})

test('tool activity summaries name folded plan updates', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({
        toolName: 'update_plan',
        args: { plan: [{ step: 'Inspect', status: 'completed' }] },
      }),
      createToolBlock({
        toolName: 'update_plan',
        args: { plan: [{ step: 'Verify', status: 'in_progress' }] },
      }),
    ],
    'zh-CN'
  )

  assert.equal(summary, '更新计划 2 次')
})

test('tool activity summaries count generic activity as tool calls', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({ toolName: 'tool_find', args: { query: 'memory' } }),
      createToolBlock({ toolName: 'tool_find', args: { query: 'capability' } }),
      createToolBlock({ toolName: 'tool_map' }),
      createToolBlock({ toolName: 'tool_read' }),
    ],
    'zh-CN'
  )

  assert.equal(summary, '调用了 4 次工具')
})

test('tool activity summaries ignore dry-run edits', () => {
  const summary = getToolActivityGroupSummary(
    [
      createToolBlock({
        toolName: 'velaros_workspace_apply_edit',
        args: { path: 'src/a.ts', dryRun: true },
      }),
      createToolBlock({ toolName: 'list_files', args: { path: 'src' } }),
    ],
    'zh-CN'
  )

  assert.equal(summary, '进行了 1 次搜索')
})
