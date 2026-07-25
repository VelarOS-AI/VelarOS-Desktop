# Workspace CLI Runner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the handwritten `@velaros-ai/workspace` CLI with a formal runner layer that supports both human commands and stable machine-oriented `tools` commands.

**Architecture:** Keep `packages/workspace/src/cli.ts` as the binary entrypoint, but move all command parsing, execution, output formatting, and error normalization into focused `packages/workspace/src/cli/**` modules. Human commands and `tools list/call/workflow` share one workspace factory, result envelope, and runner.

**Tech Stack:** TypeScript ESM, Node 20 CLI APIs, Bun test, `@velaros-ai/workspace` kernel, `createAgentTools()`, `createRecommendedWorkspace()`.

---

## File Structure

- Create `packages/workspace/src/cli/types.ts`
  - Defines parsed command requests, normalized results, CLI errors, exit codes, and workflow step types.
- Create `packages/workspace/src/cli/args.ts`
  - Parses argv into `WorkspaceCliRequest` without executing commands.
- Create `packages/workspace/src/cli/output.ts`
  - Converts successful results and failures into text or JSON output with exit codes.
- Create `packages/workspace/src/cli/workspace-factory.ts`
  - Creates the recommended workspace with default file filtering and secret redaction providers.
- Create `packages/workspace/src/cli/human-commands.ts`
  - Implements human-facing commands by calling workspace kernel methods.
- Create `packages/workspace/src/cli/tool-commands.ts`
  - Implements `tools list`, `tools call`, and `tools workflow` using `createAgentTools(workspace)`.
- Create `packages/workspace/src/cli/runner.ts`
  - Owns command dispatch, duration measurement, result envelopes, and startup error handling.
- Modify `packages/workspace/src/cli.ts`
  - Delete the old handwritten dispatcher and call the new runner entrypoint.
- Modify `packages/workspace/README.md`
  - Refresh the CLI section with human and machine examples.
- Create `packages/workspace/test/cli-runner.test.mjs`
  - Unit-tests parser/runner behavior through exported TypeScript build output.
- Create `packages/workspace/test/cli-bin.test.mjs`
  - Spawns `dist/cli.js` to verify package binary behavior, JSON envelopes, text mode, and exit codes.

---

### Task 1: Parser And Result Types

**Files:**
- Create: `packages/workspace/src/cli/types.ts`
- Create: `packages/workspace/src/cli/args.ts`
- Create: `packages/workspace/test/cli-runner.test.mjs`

- [ ] **Step 1: Write failing parser tests**

Create `packages/workspace/test/cli-runner.test.mjs`:

```js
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
```

- [ ] **Step 2: Run tests to verify RED**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: FAIL because `../dist/cli/args.js` does not exist.

- [ ] **Step 3: Add shared CLI types**

Create `packages/workspace/src/cli/types.ts`:

```ts
export type WorkspaceCliCommand =
  | 'help'
  | 'status'
  | 'read'
  | 'search'
  | 'symbols'
  | 'resolve'
  | 'prepare-edit'
  | 'commit-edit'
  | 'apply'
  | 'validate'
  | 'diff'
  | 'rollback'
  | 'journal'
  | 'tools.list'
  | 'tools.call'
  | 'tools.workflow'

export type WorkspaceCliStatus = 'ok' | 'error'

export const WorkspaceCliSchemaVersion = 1

export class WorkspaceCliError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly exitCode = 1,
    public readonly details: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'WorkspaceCliError'
  }
}

export interface WorkspaceCliRequest<TArgs extends Record<string, unknown> = Record<string, unknown>> {
  command: WorkspaceCliCommand
  json: boolean
  cwd: string | null
  args: TArgs
}

export interface WorkspaceCliSuccessEnvelope {
  schemaVersion: 1
  kind: string
  status: 'ok'
  workspaceRoot: string
  durationMs: number
  result: unknown
}

export interface WorkspaceCliErrorEnvelope {
  schemaVersion: 1
  kind: 'velaros.workspaceCli.error'
  status: 'error'
  error: {
    code: string
    message: string
    details: Record<string, unknown>
  }
}

export interface WorkspaceCliRunResult {
  envelope: WorkspaceCliSuccessEnvelope | WorkspaceCliErrorEnvelope
  text: string
  exitCode: number
}

export interface WorkspaceCliWorkflowStep {
  id: string
  tool: string
  args?: Record<string, unknown>
}
```

- [ ] **Step 4: Implement argv parsing**

Create `packages/workspace/src/cli/args.ts`:

```ts
import { WorkspaceCliError, type WorkspaceCliRequest } from './types.js'

const JsonCommands = new Set(['tools'])

function valueAfter(argv: string[], name: string): string | null {
  const index = argv.indexOf(name)
  if (index < 0) return null
  const value = argv[index + 1]
  if (!value || value.startsWith('--')) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', `${name} requires a value.`, 2, { flag: name })
  }
  return value
}

function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(name)
}

function numberFlag(argv: string[], name: string): number | undefined {
  const value = valueAfter(argv, name)
  if (value === null) return undefined
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', `${name} must be a number.`, 2, {
      flag: name,
      value,
    })
  }
  return parsed
}

function stringFlag(argv: string[], name: string): string | null {
  return valueAfter(argv, name)
}

function splitCsv(value: string | null): string[] | undefined {
  if (!value) return undefined
  const items = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return items.length > 0 ? items : undefined
}

function baseRequest(
  command: WorkspaceCliRequest['command'],
  argv: string[],
  args: Record<string, unknown>
): WorkspaceCliRequest {
  const explicitJson = hasFlag(argv, '--json')
  return {
    command,
    json: explicitJson || JsonCommands.has(argv[0] ?? ''),
    cwd: stringFlag(argv, '--cwd'),
    args,
  }
}

function requirePositional(argv: string[], index: number, message: string): string {
  const value = argv[index]
  if (!value || value.startsWith('--')) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', message, 2)
  }
  return value
}

export function parseWorkspaceCliArgs(argv: string[]): WorkspaceCliRequest {
  const command = argv[0] ?? 'help'

  if (command === 'help' || command === '--help' || command === '-h') {
    return baseRequest('help', argv, {})
  }

  if (command === 'status' || command === 'journal') {
    return baseRequest(command, argv, {})
  }

  if (command === 'read') {
    return baseRequest('read', argv, {
      path: requirePositional(argv, 1, 'read requires <path>.'),
      startLine: numberFlag(argv, '--start'),
      endLine: numberFlag(argv, '--end'),
      maxBytes: numberFlag(argv, '--max-bytes'),
    })
  }

  if (command === 'search') {
    return baseRequest('search', argv, {
      query: requirePositional(argv, 1, 'search requires <query>.'),
      regex: hasFlag(argv, '--regex'),
    })
  }

  if (command === 'symbols') {
    return baseRequest('symbols', argv, {
      path: requirePositional(argv, 1, 'symbols requires <path>.'),
    })
  }

  if (command === 'resolve') {
    return baseRequest('resolve', argv, {
      path: requirePositional(argv, 1, 'resolve requires <path>.'),
      exact: stringFlag(argv, '--exact'),
      symbol: stringFlag(argv, '--symbol'),
      kind: stringFlag(argv, '--kind'),
    })
  }

  if (command === 'prepare-edit' || command === 'commit-edit') {
    return baseRequest(command, argv, {
      input: stringFlag(argv, '--input'),
    })
  }

  if (command === 'apply' || command === 'diff' || command === 'rollback') {
    return baseRequest(command, argv, {
      transactionId: requirePositional(argv, 1, `${command} requires <transactionId>.`),
    })
  }

  if (command === 'validate') {
    return baseRequest('validate', argv, {
      transactionId: stringFlag(argv, '--transaction-id'),
      paths: splitCsv(stringFlag(argv, '--paths')),
    })
  }

  if (command === 'tools') {
    const action = argv[1]
    if (action === 'list') {
      return baseRequest('tools.list', argv, {})
    }
    if (action === 'call') {
      return baseRequest('tools.call', argv, {
        toolName: requirePositional(argv, 2, 'tools call requires <toolName>.'),
        argsJson: stringFlag(argv, '--args-json'),
        argsFile: stringFlag(argv, '--args-file'),
      })
    }
    if (action === 'workflow') {
      return baseRequest('tools.workflow', argv, {
        stepsJson: stringFlag(argv, '--steps-json'),
        stepsFile: stringFlag(argv, '--steps-file'),
      })
    }
  }

  throw new WorkspaceCliError('UNKNOWN_COMMAND', `Unknown command: ${command}`, 2, { command })
}
```

- [ ] **Step 5: Run parser tests to verify GREEN**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit parser foundation**

Run:

```bash
git add packages/workspace/src/cli/types.ts packages/workspace/src/cli/args.ts packages/workspace/test/cli-runner.test.mjs
git commit -m "feat(workspace): add CLI argument parser"
```

---

### Task 2: Output Envelopes And Workspace Factory

**Files:**
- Create: `packages/workspace/src/cli/output.ts`
- Create: `packages/workspace/src/cli/workspace-factory.ts`
- Modify: `packages/workspace/test/cli-runner.test.mjs`

- [ ] **Step 1: Add failing output tests**

Append to `packages/workspace/test/cli-runner.test.mjs`:

```js
import { formatWorkspaceCliSuccess, formatWorkspaceCliError } from '../dist/cli/output.js'
import { WorkspaceCliError } from '../dist/cli/types.js'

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
```

- [ ] **Step 2: Run tests to verify RED**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: FAIL because `../dist/cli/output.js` does not exist.

- [ ] **Step 3: Implement output formatting**

Create `packages/workspace/src/cli/output.ts`:

```ts
import {
  WorkspaceCliError,
  WorkspaceCliSchemaVersion,
  type WorkspaceCliErrorEnvelope,
  type WorkspaceCliRunResult,
  type WorkspaceCliSuccessEnvelope,
} from './types.js'

export interface FormatWorkspaceCliSuccessInput {
  kind: string
  workspaceRoot: string
  durationMs: number
  result: unknown
  json: boolean
  text: string
  exitCode?: number
}

export function formatWorkspaceCliSuccess(
  input: FormatWorkspaceCliSuccessInput
): WorkspaceCliRunResult {
  const envelope: WorkspaceCliSuccessEnvelope = {
    schemaVersion: WorkspaceCliSchemaVersion,
    kind: input.kind,
    status: 'ok',
    workspaceRoot: input.workspaceRoot,
    durationMs: input.durationMs,
    result: input.result,
  }
  return {
    envelope,
    text: input.json ? `${JSON.stringify(envelope, null, 2)}\n` : input.text,
    exitCode: input.exitCode ?? 0,
  }
}

export function normalizeWorkspaceCliError(error: any): WorkspaceCliError {
  if (error instanceof WorkspaceCliError) return error
  if (error instanceof Error) {
    return new WorkspaceCliError('EXECUTION_ERROR', error.message, 1)
  }
  return new WorkspaceCliError('EXECUTION_ERROR', String(error), 1)
}

export function formatWorkspaceCliError(error: any, json: boolean): WorkspaceCliRunResult {
  const normalized = normalizeWorkspaceCliError(error)
  const envelope: WorkspaceCliErrorEnvelope = {
    schemaVersion: WorkspaceCliSchemaVersion,
    kind: 'velaros.workspaceCli.error',
    status: 'error',
    error: {
      code: normalized.code,
      message: normalized.message,
      details: normalized.details,
    },
  }
  return {
    envelope,
    text: json
      ? `${JSON.stringify(envelope, null, 2)}\n`
      : `${normalized.code}: ${normalized.message}\n`,
    exitCode: normalized.exitCode,
  }
}
```

- [ ] **Step 4: Implement workspace factory**

Create `packages/workspace/src/cli/workspace-factory.ts`:

```ts
import {
  createFileFilterProvider,
  createRecommendedWorkspace,
  createSecretRedactionProvider,
  type Workspace,
} from '../index.js'
import { createNodeCommandProvider } from '../providers/index.js'

export interface CreateWorkspaceCliWorkspaceOptions {
  cwd: string
}

export async function createWorkspaceCliWorkspace(
  options: CreateWorkspaceCliWorkspaceOptions
): Promise<Workspace> {
  return createRecommendedWorkspace({
    root: options.cwd,
    providers: {
      command: createNodeCommandProvider(),
      fileFilter: createFileFilterProvider({
        exclude: ['node_modules/**', '.git/**', 'dist/**', 'coverage/**'],
      }),
      secretRedaction: createSecretRedactionProvider(),
    },
  })
}
```

- [ ] **Step 5: Run focused tests**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit output and factory**

Run:

```bash
git add packages/workspace/src/cli/output.ts packages/workspace/src/cli/workspace-factory.ts packages/workspace/test/cli-runner.test.mjs
git commit -m "feat(workspace): add CLI output envelopes"
```

---

### Task 3: Human Commands And Runner

**Files:**
- Create: `packages/workspace/src/cli/human-commands.ts`
- Create: `packages/workspace/src/cli/runner.ts`
- Modify: `packages/workspace/test/cli-runner.test.mjs`

- [ ] **Step 1: Add failing runner tests for human commands**

Append to `packages/workspace/test/cli-runner.test.mjs`:

```js
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

import { runWorkspaceCli } from '../dist/cli/runner.js'

async function makeCliFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-cli-'))
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(
    path.join(root, 'src/index.ts'),
    'export const value = 1\nexport function hello() { return value }\n'
  )
  return root
}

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
```

- [ ] **Step 2: Run tests to verify RED**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: FAIL because `../dist/cli/runner.js` does not exist.

- [ ] **Step 3: Implement human command execution**

Create `packages/workspace/src/cli/human-commands.ts`:

```ts
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { Workspace } from '../core/workspace.js'
import { WorkspaceCliError, type WorkspaceCliRequest } from './types.js'

async function readJsonFile(cwd: string, filePath: unknown): Promise<Record<string, unknown>> {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new WorkspaceCliError('ARGUMENT_ERROR', '--input is required.', 2)
  }
  const raw = await readFile(resolve(cwd, filePath), 'utf8')
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch (error) {
    throw new WorkspaceCliError('INVALID_JSON', `Invalid JSON in ${filePath}.`, 2, {
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

function resultText(command: string, result: any): string {
  const record = result && typeof result === 'object' ? result : null
  if (command === 'read' && record?.content !== undefined) {
    return `${String(record.content)}\n`
  }
  return `${JSON.stringify(result, null, 2)}\n`
}

export async function runHumanWorkspaceCommand(input: {
  workspace: Workspace
  cwd: string
  request: WorkspaceCliRequest
}): Promise<{ kind: string; result: unknown; text: string; exitCode?: number }> {
  const { workspace, cwd, request } = input
  const args = request.args
  let result: unknown

  if (request.command === 'help') {
    const text = `velaros-workspace

Commands:
  status
  read <path> [--start N] [--end N] [--max-bytes N]
  search <query> [--regex]
  symbols <path>
  resolve <path> --exact <text>
  resolve <path> --symbol <name> [--kind function|class|method]
  prepare-edit --input edit.json
  commit-edit --input edit.json
  apply <transactionId>
  validate [--transaction-id id] [--paths a,b]
  diff <transactionId>
  rollback <transactionId>
  journal
  tools list|call|workflow
`
    return { kind: 'velaros.workspaceCli.help', result: { commands: text }, text }
  }

  if (request.command === 'status') result = await workspace.status()
  else if (request.command === 'journal') result = workspace.getJournal()
  else if (request.command === 'read') {
    result = await workspace.read({
      path: args.path as string,
      range:
        args.startLine || args.endLine || args.maxBytes
          ? {
              startLine: args.startLine as number | undefined,
              endLine: args.endLine as number | undefined,
              maxBytes: args.maxBytes as number | undefined,
            }
          : undefined,
    })
  } else if (request.command === 'search') {
    result = await workspace.search({
      query: args.query as string,
      regex: args.regex as boolean | undefined,
    })
  } else if (request.command === 'symbols') {
    result = await workspace.listSymbols(args.path as string)
  } else if (request.command === 'resolve') {
    const exact = args.exact as string | null
    const symbol = args.symbol as string | null
    result = await workspace.resolveTarget({
      path: args.path as string,
      target: exact
        ? { exactSnippet: exact }
        : symbol
          ? { symbol: { name: symbol, kind: args.kind as string | undefined } }
          : undefined,
      expectedMatches: 1,
    })
  } else if (request.command === 'prepare-edit') {
    result = await workspace.prepareEdit(await readJsonFile(cwd, args.input))
  } else if (request.command === 'commit-edit') {
    const editInput = await readJsonFile(cwd, args.input)
    const { autoApply = true, checks, postconditions, ...prepareInput } = editInput
    const tx = await workspace.prepareEdit(prepareInput)
    const validation = await workspace.validate({
      transactionId: tx.transactionId,
      checks: checks as string[] | undefined,
      postconditions: postconditions as any,
    })
    if (!validation.ok) {
      result = { status: 'validation_failed', changed: false, applied: false, transaction: tx, validation }
    } else if (autoApply === false) {
      result = { status: 'validated', changed: false, applied: false, transaction: tx, validation }
    } else {
      const apply = await workspace.applyEdit({ transactionId: tx.transactionId })
      result = { status: 'applied', changed: true, applied: true, transaction: tx, validation, apply }
    }
  } else if (request.command === 'apply') {
    result = await workspace.applyEdit({ transactionId: args.transactionId as string })
  } else if (request.command === 'validate') {
    result = await workspace.validate({
      transactionId: args.transactionId as string | undefined,
      paths: args.paths as string[] | undefined,
    })
  } else if (request.command === 'diff') {
    result = await workspace.diff({ transactionId: args.transactionId as string })
  } else if (request.command === 'rollback') {
    result = await workspace.rollback({ transactionId: args.transactionId as string })
  } else {
    throw new WorkspaceCliError('UNKNOWN_COMMAND', `Unknown human command: ${request.command}`, 2)
  }

  return {
    kind: `velaros.workspaceCli.${request.command}`,
    result,
    text: resultText(request.command, result),
  }
}
```

- [ ] **Step 4: Implement runner dispatch**

Create `packages/workspace/src/cli/runner.ts`:

```ts
import { parseWorkspaceCliArgs } from './args.js'
import { runHumanWorkspaceCommand } from './human-commands.js'
import { formatWorkspaceCliError, formatWorkspaceCliSuccess } from './output.js'
import { createWorkspaceCliWorkspace } from './workspace-factory.js'
import type { WorkspaceCliRunResult } from './types.js'

export interface RunWorkspaceCliOptions {
  cwd?: string
}

export async function runWorkspaceCli(
  argv: string[],
  options: RunWorkspaceCliOptions = {}
): Promise<WorkspaceCliRunResult> {
  let json = argv.includes('--json') || argv[0] === 'tools'
  try {
    const request = parseWorkspaceCliArgs(argv)
    json = request.json
    const cwd = request.cwd ?? options.cwd ?? process.cwd()
    const startedAt = Date.now()
    const workspace = await createWorkspaceCliWorkspace({ cwd })
    const commandResult = await runHumanWorkspaceCommand({ workspace, cwd, request })
    return formatWorkspaceCliSuccess({
      kind: commandResult.kind,
      workspaceRoot: cwd,
      durationMs: Date.now() - startedAt,
      result: commandResult.result,
      json,
      text: commandResult.text,
      exitCode: commandResult.exitCode,
    })
  } catch (error) {
    return formatWorkspaceCliError(error, json)
  }
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()): Promise<void> {
  const result = await runWorkspaceCli(argv, { cwd })
  const stream = result.exitCode === 0 ? process.stdout : process.stderr
  stream.write(result.text)
  process.exitCode = result.exitCode
}
```

- [ ] **Step 5: Run focused tests**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit human runner**

Run:

```bash
git add packages/workspace/src/cli/human-commands.ts packages/workspace/src/cli/runner.ts packages/workspace/test/cli-runner.test.mjs
git commit -m "feat(workspace): add CLI runner for human commands"
```

---

### Task 4: Machine Tools Commands

**Files:**
- Create: `packages/workspace/src/cli/tool-commands.ts`
- Modify: `packages/workspace/src/cli/runner.ts`
- Modify: `packages/workspace/test/cli-runner.test.mjs`

- [ ] **Step 1: Add failing machine protocol tests**

Append to `packages/workspace/test/cli-runner.test.mjs`:

```js
test('runner lists workspace agent tools', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['tools', 'list'], { cwd: root })
  assert.equal(result.exitCode, 0)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.list')
  assert.ok(parsed.result.tools.some((tool) => tool.name === 'velaros_workspace_read'))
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

test('runner returns normalized unknown tool errors', async () => {
  const root = await makeCliFixture()
  const result = await runWorkspaceCli(['tools', 'call', 'missing_tool'], { cwd: root })
  assert.equal(result.exitCode, 2)
  const parsed = JSON.parse(result.text)
  assert.equal(parsed.kind, 'velaros.workspaceCli.error')
  assert.equal(parsed.error.code, 'UNKNOWN_TOOL')
})
```

- [ ] **Step 2: Run tests to verify RED**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: FAIL because `tools.*` commands still route through the human command dispatcher.

- [ ] **Step 3: Implement tools command execution**

Create `packages/workspace/src/cli/tool-commands.ts`:

```ts
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { createAgentTools } from '../agent-tools.js'
import type { Workspace } from '../core/workspace.js'
import {
  WorkspaceCliError,
  type WorkspaceCliRequest,
  type WorkspaceCliWorkflowStep,
} from './types.js'

async function readJsonPayload(
  cwd: string,
  inlineJson: unknown,
  filePath: unknown,
  fallback: unknown
): Promise<unknown> {
  if (typeof inlineJson === 'string' && typeof filePath === 'string') {
    throw new WorkspaceCliError('ARGUMENT_ERROR', 'Use inline JSON or file JSON, not both.', 2)
  }
  const raw =
    typeof inlineJson === 'string'
      ? inlineJson
      : typeof filePath === 'string'
        ? await readFile(resolve(cwd, filePath), 'utf8')
        : null
  if (raw === null) return fallback
  try {
    return raw.trim() ? JSON.parse(raw) : fallback
  } catch (error) {
    throw new WorkspaceCliError('INVALID_JSON', 'Invalid JSON payload.', 2, {
      message: error instanceof Error ? error.message : String(error),
    })
  }
}

function toolMap(workspace: Workspace) {
  return new Map(createAgentTools(workspace).map((tool) => [tool.name, tool]))
}

export async function runWorkspaceToolCommand(input: {
  workspace: Workspace
  cwd: string
  request: WorkspaceCliRequest
}): Promise<{ kind: string; result: unknown; text: string; exitCode?: number }> {
  const { workspace, cwd, request } = input
  const tools = toolMap(workspace)

  if (request.command === 'tools.list') {
    const result = {
      tools: [...tools.values()].map(({ name, description, inputSchema }) => ({
        name,
        description,
        inputSchema,
      })),
    }
    return { kind: 'velaros.workspaceCli.tools.list', result, text: `${JSON.stringify(result, null, 2)}\n` }
  }

  if (request.command === 'tools.call') {
    const toolName = request.args.toolName as string
    const tool = tools.get(toolName)
    if (!tool) {
      throw new WorkspaceCliError('UNKNOWN_TOOL', `Unknown workspace tool: ${toolName}`, 2, {
        toolName,
      })
    }
    const args = await readJsonPayload(cwd, request.args.argsJson, request.args.argsFile, {})
    const result = await tool.execute(args)
    return { kind: 'velaros.workspaceCli.tools.call', result, text: `${JSON.stringify(result, null, 2)}\n` }
  }

  if (request.command === 'tools.workflow') {
    const steps = (await readJsonPayload(
      cwd,
      request.args.stepsJson,
      request.args.stepsFile,
      []
    )) as WorkspaceCliWorkflowStep[]
    if (!Array.isArray(steps)) {
      throw new WorkspaceCliError('ARGUMENT_ERROR', 'tools workflow requires an array of steps.', 2)
    }
    const results = []
    for (const step of steps) {
      const tool = tools.get(step.tool)
      if (!tool) {
        throw new WorkspaceCliError('UNKNOWN_TOOL', `Unknown workspace tool: ${step.tool}`, 2, {
          stepId: step.id,
          toolName: step.tool,
        })
      }
      const startedAt = Date.now()
      const output = await tool.execute(step.args ?? {})
      results.push({
        id: step.id,
        tool: step.tool,
        status: 'ok',
        durationMs: Date.now() - startedAt,
        result: output,
      })
    }
    const result = { results }
    return { kind: 'velaros.workspaceCli.tools.workflow', result, text: `${JSON.stringify(result, null, 2)}\n` }
  }

  throw new WorkspaceCliError('UNKNOWN_COMMAND', `Unknown tools command: ${request.command}`, 2)
}
```

- [ ] **Step 4: Route tools commands through runner**

Modify `packages/workspace/src/cli/runner.ts`:

```ts
import { parseWorkspaceCliArgs } from './args.js'
import { runHumanWorkspaceCommand } from './human-commands.js'
import { formatWorkspaceCliError, formatWorkspaceCliSuccess } from './output.js'
import { runWorkspaceToolCommand } from './tool-commands.js'
import { createWorkspaceCliWorkspace } from './workspace-factory.js'
import type { WorkspaceCliRunResult } from './types.js'

export interface RunWorkspaceCliOptions {
  cwd?: string
}

function isToolsCommand(command: string): boolean {
  return command.startsWith('tools.')
}

export async function runWorkspaceCli(
  argv: string[],
  options: RunWorkspaceCliOptions = {}
): Promise<WorkspaceCliRunResult> {
  let json = argv.includes('--json') || argv[0] === 'tools'
  try {
    const request = parseWorkspaceCliArgs(argv)
    json = request.json
    const cwd = request.cwd ?? options.cwd ?? process.cwd()
    const startedAt = Date.now()
    const workspace = await createWorkspaceCliWorkspace({ cwd })
    const commandResult = isToolsCommand(request.command)
      ? await runWorkspaceToolCommand({ workspace, cwd, request })
      : await runHumanWorkspaceCommand({ workspace, cwd, request })
    return formatWorkspaceCliSuccess({
      kind: commandResult.kind,
      workspaceRoot: cwd,
      durationMs: Date.now() - startedAt,
      result: commandResult.result,
      json,
      text: commandResult.text,
      exitCode: commandResult.exitCode,
    })
  } catch (error) {
    return formatWorkspaceCliError(error, json)
  }
}

export async function main(argv = process.argv.slice(2), cwd = process.cwd()): Promise<void> {
  const result = await runWorkspaceCli(argv, { cwd })
  const stream = result.exitCode === 0 ? process.stdout : process.stderr
  stream.write(result.text)
  process.exitCode = result.exitCode
}
```

- [ ] **Step 5: Run focused tests**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-runner.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit tools protocol**

Run:

```bash
git add packages/workspace/src/cli/tool-commands.ts packages/workspace/src/cli/runner.ts packages/workspace/test/cli-runner.test.mjs
git commit -m "feat(workspace): add CLI tools protocol"
```

---

### Task 5: Binary Entrypoint And Spawn Tests

**Files:**
- Modify: `packages/workspace/src/cli.ts`
- Create: `packages/workspace/test/cli-bin.test.mjs`

- [ ] **Step 1: Add failing binary tests**

Create `packages/workspace/test/cli-bin.test.mjs`:

```js
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'

import { test } from 'bun:test'

const cliPath = new URL('../dist/cli.js', import.meta.url)

async function makeFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'velaros-workspace-cli-bin-'))
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(path.join(root, 'src/index.ts'), 'export const cliValue = 1\n')
  return root
}

function runCli(args, cwd) {
  return spawnSync(process.execPath, [cliPath.pathname, ...args], {
    cwd,
    encoding: 'utf8',
  })
}

test('binary read command emits JSON envelope', async () => {
  const root = await makeFixture()
  const result = runCli(['read', 'src/index.ts', '--max-bytes', '2000', '--json'], root)
  assert.equal(result.status, 0)
  const parsed = JSON.parse(result.stdout)
  assert.equal(parsed.kind, 'velaros.workspaceCli.read')
  assert.match(parsed.result.content, /cliValue/)
})

test('binary tools list defaults to JSON', async () => {
  const root = await makeFixture()
  const result = runCli(['tools', 'list'], root)
  assert.equal(result.status, 0)
  const parsed = JSON.parse(result.stdout)
  assert.equal(parsed.kind, 'velaros.workspaceCli.tools.list')
  assert.ok(parsed.result.tools.length > 0)
})

test('binary unknown command returns exit code 2', async () => {
  const root = await makeFixture()
  const result = runCli(['not-a-command', '--json'], root)
  assert.equal(result.status, 2)
  const parsed = JSON.parse(result.stderr)
  assert.equal(parsed.error.code, 'UNKNOWN_COMMAND')
})
```

- [ ] **Step 2: Run binary tests to verify RED**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-bin.test.mjs
```

Expected: FAIL because `dist/cli.js` still uses the old handwritten dispatcher and does not emit the new envelopes.

- [ ] **Step 3: Replace old CLI with thin entrypoint**

Replace all of `packages/workspace/src/cli.ts` with:

```ts
#!/usr/bin/env node
import '@velaros-ai/core/extensions'

import { main } from './cli/runner.js'

main().catch((error) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  process.stderr.write(`${message}\n`)
  process.exitCode = 1
})
```

- [ ] **Step 4: Verify old dispatcher was removed**

Run:

```bash
rg -n "command === 'replace'|json-patch|Unknown command:" packages/workspace/src/cli.ts
```

Expected: no matches.

- [ ] **Step 5: Run binary tests**

Run:

```bash
bun run --cwd packages/workspace build
bun test packages/workspace/test/cli-bin.test.mjs
```

Expected: PASS.

- [ ] **Step 6: Commit binary entrypoint**

Run:

```bash
git add packages/workspace/src/cli.ts packages/workspace/test/cli-bin.test.mjs
git commit -m "feat(workspace): replace CLI entrypoint"
```

---

### Task 6: README And Full Verification

**Files:**
- Modify: `packages/workspace/README.md`
- Verify: `packages/workspace/src/cli/**`
- Verify: `packages/workspace/test/cli*.mjs`

- [ ] **Step 1: Update README CLI examples**

In `packages/workspace/README.md`, replace the current CLI block under `## CLI` with:

````md
## CLI

Human-friendly commands:

```bash
velaros-workspace status
velaros-workspace read src/index.ts --start 1 --end 40
velaros-workspace search refreshToken
velaros-workspace symbols src/auth.ts
velaros-workspace resolve src/auth.ts --symbol refreshToken --kind function
velaros-workspace prepare-edit --input edit.json
velaros-workspace commit-edit --input edit.json
velaros-workspace validate --paths src/auth.ts
```

Machine-oriented commands return stable JSON envelopes by default:

```bash
velaros-workspace tools list
velaros-workspace tools call velaros_workspace_read --args-json '{"path":"src/index.ts","maxBytes":4000}'
velaros-workspace tools workflow --steps-file workflow.json
```

Every human command also supports `--json` for scripted use.
````

- [ ] **Step 2: Run all workspace package tests**

Run:

```bash
bun run --cwd packages/workspace test
```

Expected: PASS.

- [ ] **Step 3: Run package typecheck**

Run:

```bash
bun run --cwd packages/workspace typecheck
```

Expected: PASS.

- [ ] **Step 4: Run repository-level relevant tests**

Run:

```bash
bun test packages/workspace/test/cli-runner.test.mjs packages/workspace/test/cli-bin.test.mjs
```

Expected: PASS.

- [ ] **Step 5: Inspect final diff**

Run:

```bash
git diff --stat
git diff -- packages/workspace/src/cli.ts packages/workspace/src/cli packages/workspace/test/cli-runner.test.mjs packages/workspace/test/cli-bin.test.mjs packages/workspace/README.md
```

Expected: Diff only contains the new CLI runner layer, thin entrypoint, tests, and README CLI docs.

- [ ] **Step 6: Commit docs and verification cleanup**

Run:

```bash
git add packages/workspace/README.md
git commit -m "docs(workspace): document CLI runner protocol"
```

---

## Self-Review Checklist

- Spec coverage: the plan creates a formal `packages/workspace/src/cli/**` runner layer, supports human commands and `tools list/call/workflow`, uses stable JSON envelopes, normalizes errors and exit codes, replaces the old `cli.ts`, keeps dev-workbench independent, and adds tests.
- Placeholder scan: no task relies on deferred filler wording, vague edge handling, or missing code snippets.
- Type consistency: `WorkspaceCliRequest`, `WorkspaceCliRunResult`, `WorkspaceCliError`, and workflow step names are introduced in Task 1 and reused consistently in later tasks.
