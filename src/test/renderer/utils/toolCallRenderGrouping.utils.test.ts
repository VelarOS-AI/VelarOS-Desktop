import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import type { ContentBlock, ToolCallBlock } from '../../../shared/types'
import {
  TOOL_ACTIVITY_SUMMARY_EXCLUDED_TOOL_NAMES,
  TOOL_GROUP_COLLAPSE_MIN,
  buildToolRenderSegments,
  mergeToolCallGroups,
} from '../../../renderer/src/utils/toolCallRenderGrouping.utils'

function createToolBlock(
  toolName: string,
  id: string,
  args: Record<string, unknown> = {}
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args,
  }
}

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
    createToolBlock('apply_patch', 'patch-1', { path: 'src/a.ts' }),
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
    ['read_file:x2', 'apply_patch:x1', 'read_file:x1']
  )
})

test('tool render grouping keeps excluded tools outside activity groups', () => {
  const blocks: ContentBlock[] = [
    createToolBlock('read_file', 'read-1', { path: 'src/a.ts' }),
    createToolBlock('show_widget', 'widget-1', { title: 'demo', widget_code: '<svg></svg>' }),
    createToolBlock('read_file', 'read-2', { path: 'src/b.ts' }),
  ]
  const segments = buildToolRenderSegments(blocks)

  assert.deepEqual(TOOL_ACTIVITY_SUMMARY_EXCLUDED_TOOL_NAMES, ['show_widget'])
  assert.deepEqual(
    segments.map((segment) =>
      segment.kind === 'merged-tool'
        ? `${segment.group.toolName}:x${segment.group.blocks.length}`
        : segment.kind === 'block' && segment.block.type === 'tool-call'
          ? `${segment.block.toolName}:x1`
          : segment.kind
    ),
    ['read_file:x1', 'show_widget:x1', 'read_file:x1']
  )
})
