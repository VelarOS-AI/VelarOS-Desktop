/**
 * @test-meta
 * title: 调用摘要工具函数
 * summary: 渲染层 · 工具函数工具函数：调用摘要的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ToolCallBlock } from '@velaros/core/types'

import {
  getMergedToolGroupStatusLabel,
  getToolActivitySummary,
  getToolDescription,
  getToolDetailItems,
  getToolDetailSummary,
  getToolGroupPreview,
  getToolGroupStatusLabel,
  getToolResultSummary,
  getToolStatusLabel,
  isFileChangeToolName,
} from '../../../renderer/src/utils/tool/toolCallSummary.utils'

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
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
  }
}

test('tool call summaries prefer compact path and command previews', () => {
  assert.equal(
    getToolActivitySummary(
      createToolBlock({
        toolName: 'read_file',
        args: { path: '/Users/mac/VelarOS-Desktop/src/main/index.ts' },
      }),
      'en-US'
    ),
    'Read file · …/src/main/index.ts'
  )

  assert.equal(
    getToolDescription(
      createToolBlock({
        toolName: 'run_command',
        args: { command: 'bun run check -- --very-long-option' },
        isRunning: true,
      }),
      'en-US'
    ),
    'bun run check -- --very-long-option'
  )
})

test('tool summaries keep long text previews intact for layout-based truncation', () => {
  const url =
    'file:///Users/mac/VelarOS-Desktop/.velaros/artifacts/html/browser-preview-with-a-very-long-name.html'
  const block = createToolBlock({
    toolName: 'enter_browser_site',
    args: { url },
  })

  assert.equal(getToolDetailSummary(block, undefined, 'zh-CN'), url)
  assert.equal(getToolDescription(block, 'zh-CN'), url)
  assert.equal(getToolActivitySummary(block, 'zh-CN'), `进入网站 · ${url}`)
})

test('tool result summaries handle count and not-found shapes', () => {
  assert.equal(
    getToolResultSummary(
      createToolBlock({ toolName: 'find_files', result: { count: 2 } }),
      'en-US'
    ),
    '2 results found'
  )
  assert.equal(
    getToolResultSummary(
      createToolBlock({ toolName: 'get_project_context', result: { found: false } }),
      'en-US'
    ),
    'No results found'
  )
})

test('tool descriptions fall back to localized static descriptions', () => {
  assert.equal(
    getToolDescription(createToolBlock({ toolName: 'browser_show_page' }), 'zh-CN'),
    '连接当前内嵌浏览器页面。'
  )
  assert.equal(
    getToolDescription(createToolBlock({ toolName: 'browser_act' }), 'en-US'),
    'Execute one browser action: target click/fill, navigation, scroll, keyboard, mouse, wait, viewport, or zoom.'
  )
})

test('tool status labels show running or elapsed duration', () => {
  assert.equal(
    getToolStatusLabel(
      createToolBlock({
        toolName: 'browser_navigate_page',
        isRunning: true,
        startedAt: 1000,
      }),
      'zh-CN'
    ),
    '执行中'
  )
  assert.equal(
    getToolStatusLabel(
      createToolBlock({
        toolName: 'browser_navigate_page',
        startedAt: 1000,
        finishedAt: 2750,
      }),
      'zh-CN'
    ),
    '2秒'
  )
  assert.equal(
    getToolStatusLabel(
      createToolBlock({
        toolName: 'run_command',
        startedAt: 1000,
        finishedAt: 1_201_000,
        result: { durationMs: 50 },
      }),
      'zh-CN'
    ),
    '50ms'
  )
  assert.equal(
    getToolStatusLabel(
      createToolBlock({
        toolName: 'run_command',
        startedAt: 1000,
        finishedAt: 1_201_000,
        result: { elapsedMs: 83 },
      }),
      'en-US'
    ),
    '83ms'
  )
  assert.equal(
    getToolStatusLabel(
      createToolBlock({
        toolName: 'browser_navigate_page',
        startedAt: 1000,
        finishedAt: 1000,
      }),
      'en-US'
    ),
    null
  )
  assert.equal(
    getToolStatusLabel(
      createToolBlock({
        toolName: 'browser_hide_page',
        result: { durationMs: 0 },
      }),
      'zh-CN'
    ),
    null
  )
  assert.equal(
    getToolGroupStatusLabel(
      [
        createToolBlock({
          toolName: 'browser_show_page',
          startedAt: 1000,
          finishedAt: 2000,
        }),
        createToolBlock({
          toolName: 'browser_hide_page',
          result: { durationMs: 500 },
        }),
      ],
      'en-US'
    ),
    '2s'
  )
  assert.equal(
    getToolGroupStatusLabel(
      [
        createToolBlock({
          toolName: 'run_command',
          startedAt: 1000,
          finishedAt: 1_201_000,
          result: { durationMs: 50 },
        }),
        createToolBlock({
          toolName: 'run_command',
          startedAt: 2000,
          finishedAt: 1_201_000,
          result: { durationMs: 83 },
        }),
      ],
      'zh-CN'
    ),
    '133ms'
  )
  assert.equal(
    getToolGroupStatusLabel(
      [
        createToolBlock({
          toolName: 'browser_show_page',
          startedAt: 1000,
          finishedAt: 1000,
        }),
        createToolBlock({
          toolName: 'browser_hide_page',
          result: { durationMs: 0 },
        }),
      ],
      'en-US'
    ),
    null
  )
  assert.equal(
    getToolGroupStatusLabel(
      [
        createToolBlock({
          toolName: 'browser_show_page',
          startedAt: 1000,
          finishedAt: 2000,
        }),
        createToolBlock({
          toolName: 'browser_hide_page',
          isRunning: true,
        }),
      ],
      'en-US'
    ),
    'Running'
  )
  assert.equal(
    getMergedToolGroupStatusLabel(
      [
        createToolBlock({
          toolName: 'tool_find',
          startedAt: 1000,
          finishedAt: 2000,
        }),
        createToolBlock({
          toolName: 'tool_find',
          result: { durationMs: 500 },
        }),
      ],
      'zh-CN'
    ),
    '2秒 · ×2'
  )
  assert.equal(
    getMergedToolGroupStatusLabel(
      [
        createToolBlock({ toolName: 'tool_find' }),
        createToolBlock({ toolName: 'tool_find' }),
      ],
      'en-US'
    ),
    '×2'
  )
})

test('tool detail items expand multi-file path arguments for merged rows', () => {
  assert.deepEqual(
    getToolDetailItems(
      createToolBlock({
        toolName: 'read_files',
        args: {
          paths: [
            '/Users/mac/VelarOS-Desktop/src/main/index.ts',
            '/Users/mac/VelarOS-Desktop/src/renderer/src/App.tsx',
            '/Users/mac/VelarOS-Desktop/src/shared/types/index.ts',
          ],
        },
      })
    ),
    ['…/src/main/index.ts', '…/renderer/src/App.tsx', '…/shared/types/index.ts']
  )
})

test('tool detail items keep long command text for layout-based truncation', () => {
  const command =
    'cd /Users/mac/VelarOS-Desktop/.data/storage/sessions/session-demo && bun run build'

  assert.deepEqual(
    getToolDetailItems(
      createToolBlock({
        toolName: 'run_command',
        args: { command },
      })
    ),
    [command]
  )
})

test('tool summaries show enabled tool categories', () => {
  const block = createToolBlock({
    toolName: 'tool_map',
    args: {
      op: 'replace',
      pageIn: ['capability:workspace-inspect', 'capability:workspace-execute'],
      reason: 'Need to inspect files and run checks',
    },
    isRunning: true,
  })

  assert.equal(getToolDescription(block, 'zh-CN'), '工作区检索、验证与执行')
  assert.equal(
    getToolDetailSummary(block, undefined, 'en-US'),
    'Workspace inspect, Workspace execute'
  )
  assert.deepEqual(getToolDetailItems(block, undefined, 'zh-CN'), ['工作区检索', '验证与执行'])
})

test('tool group previews dedupe repeated activity labels', () => {
  const preview = getToolGroupPreview(
    [
      createToolBlock({ toolName: 'read_file', args: { path: 'src/main/index.ts' } }),
      createToolBlock({ toolName: 'read_file', args: { path: 'src/main/index.ts' } }),
      createToolBlock({ toolName: 'search_in_files', args: { query: 'ExecutionStore' } }),
    ],
    'en-US'
  )

  assert.equal(preview, 'Read file · src/main/index.ts and 3 operations')
})

test('tool summary file-change detection mirrors renderer file change tools', () => {
  // @velaros/workspace kernel transaction tools
  assert.equal(isFileChangeToolName('ws_commit_edit'), true)
  assert.equal(isFileChangeToolName('ws_apply_edit'), true)
  assert.equal(isFileChangeToolName('ws_rollback'), true)
  assert.equal(isFileChangeToolName('ws_run_batch'), true)
  assert.equal(isFileChangeToolName('move_file'), true)
  // these are no longer file-change tools (removed or reclassified)
  assert.equal(isFileChangeToolName('write_file'), false)
  assert.equal(isFileChangeToolName('edit_file'), false)
  assert.equal(isFileChangeToolName('ws_prepare_edit'), false)
  assert.equal(isFileChangeToolName('ws_validate'), false)
  assert.equal(isFileChangeToolName('read_file'), false)
})
