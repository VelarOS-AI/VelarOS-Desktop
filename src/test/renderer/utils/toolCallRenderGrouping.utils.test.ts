/**
 * @test-meta
 * title: 调用渲染分组工具函数
 * summary: 渲染层 · 工具函数工具函数：调用渲染分组的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ContentBlock, ToolCallBlock } from '@velaros/core/types'

import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  mergeToolCallGroups,
  TOOL_ACTIVITY_SUMMARY_EXCLUDED_TOOL_NAMES,
  TOOL_ACTIVITY_SUMMARY_INTERACTION_TOOL_NAMES,
  TOOL_GROUP_COLLAPSE_MIN,
} from '../../../renderer/src/utils/tool/toolCallRenderGrouping.utils'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ToolRenderGroupingSourcePath = resolve(
  TestDir,
  '../../../renderer/src/utils/tool/toolCallRenderGrouping.utils.ts'
)

function createToolBlock(
  toolName: string,
  id: string,
  args: Record<string, unknown> = {},
  isRunning = false
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args,
    isRunning,
  }
}

test('representative tool block prefers the latest running block without reverse cloning', () => {
  const blocks = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }, true),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
    createToolBlock('read_file', 'read-3', { path: 'src/c.ts' }, true),
  ]
  const groups = mergeToolCallGroups(blocks)
  const source = readFileSync(ToolRenderGroupingSourcePath, 'utf8')

  assert.equal(groups[0]?.representative.toolCallId, 'read-3')
  assert.equal(/\[\s*\.\.\.blocks\s*\]\.reverse\(\)\.find/u.test(source), false)
})

test('tool render grouping merges repeated outer tools before folding', () => {
  const segments = buildToolRenderSegments([
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
    createToolBlock('read_file', 'read-3', { path: 'src/c.ts' }),
    createToolBlock('search_in_files', 'search-1', { query: 'MessageBubble' }),
    createToolBlock('run_command', 'run-1', { command: 'bun test' }),
  ])

  assert.equal(segments.length, 3)
  assert.equal(segments[0]?.kind, 'merged-tool')
  assert.equal(segments[0]?.kind === 'merged-tool' ? segments[0].group.blocks.length : 0, 3)
  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'merged-tool'
        ? `${segment.group.toolName}:x${segment.group.blocks.length}`
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x3', 'search_in_files:x1', 'run_command:x1']
  )
})

test('tool render grouping folds after merged tool kinds reach the threshold', () => {
  const blocks = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
    createToolBlock('search_in_files', 'search-1', { query: 'MessageBubble' }),
    createToolBlock('run_command', 'run-1', { command: 'bun test' }),
    createToolBlock('list_directory', 'list-1', { path: 'src' }),
  ]
  const segments = buildToolRenderSegments(blocks)

  assert.equal(TOOL_GROUP_COLLAPSE_MIN, 4)
  assert.deepEqual(
    mergeToolCallGroups(blocks).map((group) => `${group.toolName}:x${group.blocks.length}`),
    ['read_file:x2', 'search_in_files:x1', 'run_command:x1', 'list_directory:x1']
  )
  assert.equal(segments.length, 1)
  assert.equal(segments[0]?.kind, 'tool-group')
  assert.equal(segments[0]?.kind === 'tool-group' ? segments[0].blocks.length : 0, blocks.length)
})

test('tool render grouping keeps file change tools outside generic merge groups', () => {
  const blocks: ContentBlock[] = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
    createToolBlock('ws_apply_edit', 'edit-1', { path: 'src/a.ts' }),
    createToolBlock('read_file', 'read-3', { path: 'src/c.ts' }),
  ]
  const segments = buildToolRenderSegments(blocks)

  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'merged-tool'
        ? `${segment.group.toolName}:x${segment.group.blocks.length}`
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x2', 'ws_apply_edit:x1', 'read_file:x1']
  )
})

test('tool render grouping keeps excluded tools outside activity groups', () => {
  const blocks: ContentBlock[] = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('show_widget', 'widget-1', { title: 'demo', widget_code: '<svg></svg>' }),
    createToolBlock('update_plan', 'plan-1', {
      plan: [{ step: 'Inspect', status: 'completed' }],
    }),
    createToolBlock('ws_apply_edit', 'edit-1', { path: 'src/a.ts', edits: [] }),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
  ]
  const segments = buildToolRenderSegments(blocks)

  assert.deepEqual(TOOL_ACTIVITY_SUMMARY_EXCLUDED_TOOL_NAMES, [
    'show_widget',
    'update_plan',
  ])
  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'merged-tool'
        ? `${segment.group.toolName}:x${segment.group.blocks.length}`
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x1', 'show_widget:x1', 'update_plan:x1', 'ws_apply_edit:x1', 'read_file:x1']
  )
})

test('tool render grouping gives approval notice cards stable keys', () => {
  const segments = buildToolRenderSegments([
    {
      type: 'capability-auto-approval',
      notice: {
        id: 'capability-auto-approval:workspace-execute:none:123',
        categories: ['workspace-execute'],
        promptFeatures: [],
        reason: 'Need command execution',
        message: '全局自动批准已允许这次按需能力请求。',
        approvedAt: 123,
      },
    },
    {
      type: 'workspace-auto-approval',
      notice: {
        id: 'workspace-auto-approval:add:/repo-b:123',
        path: '/repo-b',
        reason: 'Use this project for follow-up tools.',
        action: 'add',
        message: '全局自动批准已允许加入并切换该工作区。',
        approvedAt: 123,
      },
    },
  ])

  assert.deepEqual(
    segments.map((segment) => segment.key),
    [
      'capability-auto-approval:capability-auto-approval:workspace-execute:none:123',
      'workspace-auto-approval:workspace-auto-approval:add:/repo-b:123',
    ]
  )
})

test('failed excluded tools are eligible for activity collapse', () => {
  const successfulWidget = createToolBlock('show_widget', 'widget-1', {
    title: 'demo',
    widget_code: '<svg></svg>',
  })
  const failedWidget: ToolCallBlock = {
    ...successfulWidget,
    toolCallId: 'widget-2',
    error: 'Render failed',
  }

  assert.equal(isToolActivitySummaryExcludedToolCall(successfulWidget), true)
  assert.equal(isToolActivitySummaryExcludedToolCall(failedWidget), false)
})

test('tool render grouping keeps batch edits visible even when surrounding tools would fold', () => {
  const segments = buildToolRenderSegments([
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('search_in_files', 'search-1', { query: 'BatchEditToolRender' }),
    createToolBlock('ws_apply_edit', 'edit-1', {
      path: 'src/a.ts',
      edits: [{ oldText: 'function myFunction', newText: 'function myFunction() { return true }' }],
    }),
    createToolBlock('run_command', 'run-1', { command: 'bun test' }),
    createToolBlock('list_files', 'list-1', { path: 'src' }),
    createToolBlock('find_files', 'find-1', { query: 'batch' }),
    createToolBlock('get_project_info', 'info-1', {}),
  ])

  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'tool-group'
        ? 'tool-group'
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x1', 'search_in_files:x1', 'ws_apply_edit:x1', 'tool-group']
  )
})

test('tool render grouping keeps update_plan visible even when surrounding tools would fold', () => {
  const segments = buildToolRenderSegments([
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('search_in_files', 'search-1', { query: 'PlanToolRender' }),
    createToolBlock('update_plan', 'plan-1', {
      plan: [{ step: 'Inspect', status: 'completed' }],
    }),
    createToolBlock('run_command', 'run-1', { command: 'bun test' }),
    createToolBlock('list_files', 'list-1', { path: 'src' }),
    createToolBlock('find_files', 'find-1', { query: 'plan' }),
    createToolBlock('get_project_info', 'info-1', {}),
  ])

  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'tool-group'
        ? 'tool-group'
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x1', 'search_in_files:x1', 'update_plan:x1', 'tool-group']
  )
})

test('tool render grouping can keep only the latest update_plan outside folds', () => {
  const segments = buildToolRenderSegments(
    [
      createToolBlock('update_plan', 'plan-1', {
        plan: [{ step: 'Inspect', status: 'completed' }],
      }),
      createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
      createToolBlock('search_in_files', 'search-1', { query: 'PlanToolRender' }),
      createToolBlock('update_plan', 'plan-2', {
        plan: [{ step: 'Verify', status: 'in_progress' }],
      }),
    ],
    1,
    {
      isToolActivitySummaryExcludedToolCall: (block) =>
        block.toolName === 'update_plan'
          ? block.toolCallId === 'plan-2'
          : isToolActivitySummaryExcludedToolCall(block),
    }
  )

  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'tool-group'
        ? 'tool-group'
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:${segment.block.toolCallId}`
          : segment.kind
    ),
    ['tool-group', 'update_plan:plan-2']
  )
})

test('tool render grouping keeps pending user-interaction tools outside activity groups', () => {
  const blocks: ContentBlock[] = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('show_user_action_cards', 'ask-1', { question: 'Which option?' }, true),
    createToolBlock('request_confirmation', 'confirm-1', { message: 'Proceed?' }, true),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
  ]
  const segments = buildToolRenderSegments(blocks)

  assert.deepEqual(TOOL_ACTIVITY_SUMMARY_INTERACTION_TOOL_NAMES, [
    'show_user_action_cards',
    'request_confirmation',
  ])
  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'merged-tool'
        ? `${segment.group.toolName}:x${segment.group.blocks.length}`
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x1', 'show_user_action_cards:x1', 'request_confirmation:x1', 'read_file:x1']
  )
})

test('tool render grouping keeps completed user-interaction tools outside activity groups', () => {
  const blocks: ContentBlock[] = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('show_user_action_cards', 'ask-1', { question: 'Which option?' }),
    createToolBlock('request_confirmation', 'confirm-1', { message: 'Proceed?' }),
    createToolBlock('search_in_files', 'search-1', { query: 'MessageBubble' }),
  ]
  const segments = buildToolRenderSegments(blocks)

  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'merged-tool'
        ? `${segment.group.toolName}:x${segment.group.blocks.length}`
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x1', 'show_user_action_cards:x1', 'request_confirmation:x1', 'search_in_files:x1']
  )
})
