import assert from 'node:assert/strict'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { test } from 'node:test'

import { parseWorkspaceCliArgs } from '../dist/cli/args.js'
import { formatWorkspaceCliError, formatWorkspaceCliSuccess } from '../dist/cli/output.js'
import { runWorkspaceCli } from '../dist/cli/runner.js'
import { WorkspaceCliError } from '../dist/cli/types.js'
import { WorkspaceError } from '../dist/errors.js'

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

test('parse global flags before command', () => {
  assert.deepEqual(parseWorkspaceCliArgs(['--json', 'read', 'src/index.ts']), {
    command: 'read',
    json: true,
    cwd: null,
    args: {
      path: 'src/index.ts',
      startLine: undefined,
      endLine: undefined,
      maxBytes: undefined,
    },
  })

  assert.deepEqual(parseWorkspaceCliArgs(['--cwd', '/tmp/project', 'read', 'src/index.ts']), {
    command: 'read',
    json: false,
    cwd: '/tmp/project',
    args: {
      path: 'src/index.ts',
      startLine: undefined,
      endLine: undefined,
      maxBytes: undefined,
    },
  })
})

test('tools commands default to json output', () => {
  assert.deepEqual(parseWorkspaceCliArgs(['tools', 'list']), {
    command: 'tools.list',
    json: true,
    cwd: null,
    args: {},
  })

  assert.deepEqual(parseWorkspaceCliArgs(['tools', 'workflow']), {
    command: 'tools.workflow',
    json: true,
    cwd: null,
    args: {
      stepsJson: null,
      stepsFile: null,
    },
  })
})

test('parse validates missing command arguments', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['tools', 'call']),
    'ARGUMENT_ERROR',
    /tools call requires <toolName>/,
    {}
  )
})

test('parse validates missing positional arguments after leading global flags', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['--cwd', '/tmp/project', 'tools', 'call']),
    'ARGUMENT_ERROR',
    /tools call requires <toolName>/,
    {}
  )
})

test('parse reports unknown command details', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['bogus']),
    'UNKNOWN_COMMAND',
    /Unknown command: bogus/,
    { command: 'bogus' }
  )
})

test('parse reports unknown tools action details', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['tools', 'bogus']),
    'UNKNOWN_COMMAND',
    /Unknown command: tools\.bogus/,
    { command: 'tools.bogus' }
  )
})

test('parse validates missing flag values', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'src/index.ts', '--max-bytes']),
    'ARGUMENT_ERROR',
    /--max-bytes requires a value/,
    { flag: '--max-bytes' }
  )
})

test('parse rejects empty numeric flag values', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'src/index.ts', '--max-bytes', '']),
    'ARGUMENT_ERROR',
    /--max-bytes requires a value/,
    { flag: '--max-bytes' }
  )
})

test('parse rejects empty cwd flag values', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['--cwd', '', 'status']),
    'ARGUMENT_ERROR',
    /--cwd requires a value/,
    { flag: '--cwd' }
  )
})

test('parse validates numeric flags', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'src/index.ts', '--start', 'NaN']),
    'ARGUMENT_ERROR',
    /--start must be a number/,
    { flag: '--start', value: 'NaN' }
  )
})

test('parse rejects extra status positional arguments', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['status', 'extra']),
    'ARGUMENT_ERROR',
    /status received unexpected argument/,
    { command: 'status', argument: 'extra' }
  )
})

test('parse rejects extra read positional arguments', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'src/index.ts', 'extra']),
    'ARGUMENT_ERROR',
    /read received unexpected argument/,
    { command: 'read', argument: 'extra' }
  )
})

test('parse rejects unknown read flags', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'src/index.ts', '--bogus']),
    'ARGUMENT_ERROR',
    /read received unknown flag/,
    { command: 'read', flag: '--bogus' }
  )
})

test('parse rejects extra tools list positional arguments', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['tools', 'list', 'extra']),
    'ARGUMENT_ERROR',
    /tools list received unexpected argument/,
    { command: 'tools.list', argument: 'extra' }
  )
})

test('parse rejects unknown tools call flags', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['tools', 'call', 'velaros_workspace_read', '--bad']),
    'ARGUMENT_ERROR',
    /tools call received unknown flag/,
    { command: 'tools.call', flag: '--bad' }
  )
})

test('parse rejects arguments after status json flag', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['status', '--json', 'extra']),
    'ARGUMENT_ERROR',
    /status received unexpected argument/,
    { command: 'status', argument: 'extra' }
  )
})

test('parse rejects flags after status json flag', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['status', '--json', '--bad']),
    'ARGUMENT_ERROR',
    /status received unknown flag/,
    { command: 'status', flag: '--bad' }
  )
})

test('parse rejects arguments after search regex flag', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['search', 'foo', '--regex', 'extra']),
    'ARGUMENT_ERROR',
    /search received unexpected argument/,
    { command: 'search', argument: 'extra' }
  )
})

test('parse rejects arguments after tools list json flag', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['tools', 'list', '--json', 'extra']),
    'ARGUMENT_ERROR',
    /tools list received unexpected argument/,
    { command: 'tools.list', argument: 'extra' }
  )
})

test('parse rejects arguments after read json flag', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'src/index.ts', '--json', 'extra']),
    'ARGUMENT_ERROR',
    /read received unexpected argument/,
    { command: 'read', argument: 'extra' }
  )
})

test('parse validates repeated cwd flag values', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['status', '--cwd', '/tmp', '--cwd']),
    'ARGUMENT_ERROR',
    /--cwd requires a value/,
    { flag: '--cwd' }
  )
})

test('parse validates repeated numeric flag values', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['read', 'p', '--start', '1', '--start']),
    'ARGUMENT_ERROR',
    /--start requires a value/,
    { flag: '--start' }
  )
})

test('parse validates repeated tools args flag values', () => {
  assertWorkspaceCliError(
    () => parseWorkspaceCliArgs(['tools', 'call', 'x', '--args-json', '{}', '--args-json']),
    'ARGUMENT_ERROR',
    /--args-json requires a value/,
    { flag: '--args-json' }
  )
})

test('format success as JSON envelope', () => {
  const formatted = formatWorkspaceCliSuccess({
    kind: 'velaros.workspaceCli.status',
    workspaceRoot: '/tmp/project',
    durationMs: 7,
    result: { ok: true },
    json: true,
    text: 'status: ok',
  })
  assert.equal(formatted.exitCode, 0)
  assert.deepEqual(JSON.parse(formatted.text), {
    schemaVersion: 1,
    kind: 'velaros.workspaceCli.status',
    status: 'ok',
    workspaceRoot: '/tmp/project',
    durationMs: 7,
    result: { ok: true },
  })
})

test('format errors as stable JSON envelopes', () => {
  const formatted = formatWorkspaceCliError(
    new WorkspaceCliError('UNKNOWN_TOOL', 'Unknown workspace tool: x', 2, { toolName: 'x' }),
    true
  )
  assert.equal(formatted.exitCode, 2)
  assert.deepEqual(JSON.parse(formatted.text), {
    schemaVersion: 1,
    kind: 'velaros.workspaceCli.error',
    status: 'error',
    error: {
      code: 'UNKNOWN_TOOL',
      message: 'Unknown workspace tool: x',
      details: { toolName: 'x' },
    },
  })
})

test('format workspace domain errors as stable JSON envelopes', () => {
  const formatted = formatWorkspaceCliError(
    new WorkspaceError(
      'TARGET_NOT_FOUND',
      'Could not find requested target',
      { path: 'src/index.ts', matches: 0 },
      'Refresh symbols and try again.'
    ),
    true
  )
  assert.equal(formatted.exitCode, 1)
  assert.deepEqual(JSON.parse(formatted.text), {
    schemaVersion: 1,
    kind: 'velaros.workspaceCli.error',
    status: 'error',
    error: {
      code: 'TARGET_NOT_FOUND',
      message: 'Could not find requested target',
      details: {
        path: 'src/index.ts',
        matches: 0,
        suggestedNextAction: 'Refresh symbols and try again.',
      },
    },
  })
})

test('runner reads a file with JSON envelope', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(
    ['read', 'src/index.ts', '--max-bytes', '2000', '--json'],
    { cwd: root }
  )
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.read')
  assert.equal(parsed.status, 'ok')
  assert.equal(parsed.workspaceRoot, root)
  assert.match(parsed.result.content, /export const value/)
})

test('runner reads a file without range flags', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['read', 'src/index.ts', '--json'], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.read')
  assert.equal(parsed.status, 'ok')
  assert.match(parsed.result.content, /export function hello/)
})

test('runner commit-edit applies an input file transaction', async () => {
  const root = await makeCliFixture()
  const inputPath = path.join(root, 'edit.json')
  await fs.writeFile(
    inputPath,
    JSON.stringify({
      operations: [{
        operation: {
          type: 'replace_text',
          path: 'src/index.ts',
          oldText: 'value = 1',
          newText: 'value = 2',
        },
      }],
    })
  )

  const result = await runWorkspaceCli(['commit-edit', '--input', inputPath, '--json'], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.commit-edit')
  assert.equal(parsed.result.status, 'applied')
  assert.match(await fs.readFile(path.join(root, 'src/index.ts'), 'utf8'), /value = 2/)
})

test('runner commit-edit reports missing input files with stable error code', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['commit-edit', '--input', 'missing.json', '--json'], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.status, 'error')
  assert.equal(parsed.error.code, 'INPUT_FILE_ERROR')
  assert.equal(parsed.error.details.path, 'missing.json')
  assert.match(parsed.error.details.message, /missing\.json/)
})

test('runner emits JSON parse errors for tools commands after leading global flags', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['--cwd', root, 'tools', 'bogus'])
  assert.equal(result.exitCode, 2)
  assert.doesNotThrow(() => JSON.parse(result.text))
  assert.equal(JSON.parse(result.text).error.code, 'UNKNOWN_COMMAND')
})

test('runner lists workspace agent tools', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['tools', 'list'], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'velaros_workspace_read'))
})

test('runner lists velaros_workspace_file_stat agent tool', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['tools', 'list'], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'velaros_workspace_file_stat'))
})

test('runner calls a workspace agent tool', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'call',
    'velaros_workspace_read',
    '--args-json',
    '{"path":"src/index.ts","maxBytes":2000}',
  ], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.call')
  assert.match(parsed.result.content, /hello/)
})

test('runner calls velaros_workspace_file_stat without returning content', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'call',
    'velaros_workspace_file_stat',
    '--args-json',
    '{"path":"src/index.ts"}',
  ], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.call')
  assert.equal(parsed.result.path, 'src/index.ts')
  assert.equal(parsed.result.exists, true)
  assert.ok(parsed.result.lineCount >= 1)
  assert.equal(Object.hasOwn(parsed.result, 'content'), false)
})

test('runner rejects empty inline tool call JSON payloads', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'call',
    'velaros_workspace_read',
    '--args-json',
    '',
  ], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'INVALID_JSON')
  assert.match(parsed.error.details.message, /JSON/)
})

test('runner rejects non-object tool call JSON payloads', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'call',
    'velaros_workspace_read',
    '--args-json',
    'null',
  ], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'ARGUMENT_ERROR')
})

test('runner rejects inline and file tool call JSON payloads together', async () => {
  const root = await makeCliFixture()
  const argsPath = path.join(root, 'args.json')
  await fs.writeFile(argsPath, '{"path":"src/index.ts","maxBytes":2000}')

  const result = await runWorkspaceCli([
    'tools',
    'call',
    'velaros_workspace_read',
    '--args-json',
    '',
    '--args-file',
    argsPath,
  ], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'ARGUMENT_ERROR')
})

test('runner executes a sequential tools workflow', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'workflow',
    '--steps-json',
    '[{"id":"read","tool":"velaros_workspace_read","args":{"path":"src/index.ts","maxBytes":2000}}]',
  ], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.workflow')
  assert.equal(parsed.result.results[0].id, 'read')
  assert.equal(parsed.result.results[0].status, 'ok')
})

test('runner rejects empty inline tools workflow JSON payloads', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'workflow',
    '--steps-json',
    '',
  ], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'INVALID_JSON')
  assert.match(parsed.error.details.message, /JSON/)
})

test('runner rejects malformed tools workflow steps', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'workflow',
    '--steps-json',
    '[null]',
  ], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'ARGUMENT_ERROR')
  assert.deepEqual(parsed.error.details, { stepIndex: 0 })
})

test('runner rejects non-object tools workflow step args', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli([
    'tools',
    'workflow',
    '--steps-json',
    '[{"tool":"velaros_workspace_read","args":null}]',
  ], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'ARGUMENT_ERROR')
  assert.deepEqual(parsed.error.details, { stepIndex: 0, field: 'args' })
})

test('runner returns normalized unknown tool errors', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['tools', 'call', 'missing_tool'], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'UNKNOWN_TOOL')
})

async function makeCliFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-cli-'))
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(
    path.join(root, 'src/index.ts'),
    'export const value = 1\nexport function hello() { return value }\n'
  )
  return root
}

function assertWorkspaceCliError(fn, code, message, details) {
  assert.throws(
    fn,
    (error) => {
      assert.ok(error instanceof WorkspaceCliError)
      assert.equal(error.code, code)
      assert.equal(error.exitCode, 2)
      assert.match(error.message, message)
      assert.deepEqual(error.details, details)
      return true
    }
  )
}
