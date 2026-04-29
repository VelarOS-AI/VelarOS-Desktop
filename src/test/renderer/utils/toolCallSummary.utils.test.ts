import assert from 'node:assert/strict'
import test from 'node:test'
import '../../../shared/extensions'
import type { ToolCallBlock } from '../../../shared/types'
import {
  getToolActivitySummary,
  getToolDescription,
  getToolGroupPreview,
  getToolResultSummary,
  isFileChangeToolName,
} from '../../../renderer/src/utils/toolCallSummary.utils'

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
  assert.equal(isFileChangeToolName('write_file'), true)
  assert.equal(isFileChangeToolName('apply_patch'), true)
  assert.equal(isFileChangeToolName('replace_text'), true)
  assert.equal(isFileChangeToolName('replace_lines'), true)
  assert.equal(isFileChangeToolName('delete_file'), false)
})
