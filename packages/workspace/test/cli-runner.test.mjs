import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { parseWorkspaceCliArgs } from '../dist/cli/args.js'

test('parse human read command', () => {
  assert.deepEqual(
    parseWorkspaceCliArgs(['read', 'src/index.ts', '--start', '2', '--end', '9', '--max-bytes', '1200', '--json']),
    {
      command: 'read',
      json: true,
      cwd: null,
      args: {
        path: 'src/index.ts',
        startLine: 2,
        endLine: 9,
        maxBytes: 1200,
      },
    }
  )
})

test('parse machine tool call command', () => {
  assert.deepEqual(
    parseWorkspaceCliArgs([
      'tools',
      'call',
      'velaros_workspace_read',
      '--args-json',
      '{"path":"src/index.ts","maxBytes":4000}',
      '--json',
    ]),
    {
      command: 'tools.call',
      json: true,
      cwd: null,
      args: {
        toolName: 'velaros_workspace_read',
        argsJson: '{"path":"src/index.ts","maxBytes":4000}',
        argsFile: null,
      },
    }
  )
})

test('parse validates missing command arguments', () => {
  assert.throws(
    () => parseWorkspaceCliArgs(['tools', 'call']),
    /tools call requires <toolName>/
  )
})
