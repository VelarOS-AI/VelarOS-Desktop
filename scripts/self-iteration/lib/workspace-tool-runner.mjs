import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import '@velaros/core/extensions'
import { createWorkspace } from '@velaros/workspace'
import { createNodeCommandProvider } from '@velaros/workspace/providers'
import { installApprovalProvider, withApprovalContext } from '@velaros/workspace/velaros'
import { workspaceEditTools, workspaceInspectTools } from '../../../src/main/tools/collections/workspace/Collection.ts'
import { z } from 'zod'

const WorkspaceToolCallKind = 'velaros.selfIterationLocalWorkspaceToolCall'
const WorkspaceToolManifestKind = 'velaros.selfIterationLocalWorkspaceToolManifest'
const WorkspaceToolSmokeKind = 'velaros.selfIterationWorkspaceToolSmoke'
const WorkspaceToolStressKind = 'velaros.selfIterationWorkspaceToolStress'
const WorkspaceToolWorkflowKind = 'velaros.selfIterationLocalWorkspaceToolWorkflow'

const CoreWorkspaceToolNames = {
  status: 'velaros_workspace_status',
  read: 'velaros_workspace_read',
  search: 'velaros_workspace_search',
  listFiles: 'velaros_workspace_list_files',
  symbols: 'velaros_workspace_symbols',
  resolveTarget: 'velaros_workspace_resolve_target',
  buildEvidence: 'velaros_workspace_build_evidence',
  prepareEdit: 'velaros_workspace_prepare_edit',
  amendEdit: 'velaros_workspace_amend_edit',
  commitEdit: 'velaros_workspace_commit_edit',
  applyEdit: 'velaros_workspace_apply_edit',
  validate: 'velaros_workspace_validate',
  rollback: 'velaros_workspace_rollback',
  diff: 'velaros_workspace_diff',
  runBatch: 'velaros_workspace_run_batch',
}

const WorkspaceToolCollections = {
  ...workspaceInspectTools,
  ...workspaceEditTools,
}

const CoreWorkspaceToolNameSet = new Set(Object.values(CoreWorkspaceToolNames))

const ToolCatalog = Object.fromEntries(
  Object.entries(WorkspaceToolCollections).filter(([name]) => CoreWorkspaceToolNameSet.has(name))
)

const ExpectedEditOperationTypes = [
  'replace_text',
  'delete_text',
  'insert_text',
  'insert_text_at_anchor',
  'append_text',
  'prepend_text',
  'create_file',
  'delete_file',
  'rename_file',
  'replace_symbol',
  'insert_before_symbol',
  'insert_after_symbol',
  'add_import',
  'remove_import',
  'json_patch',
  'custom',
]

function nowIso() {
  return new Date().toISOString()
}

function createCodingSession() {
  return {
    getSnapshot: () => ({
      modifiedPaths: [],
      hasWorkspaceEdits: false,
      hasWorkspaceInspection: false,
      needsChangeInspection: false,
      needsVerificationCommand: false,
      reminderIssuedForCurrentEdits: false,
      latestVerificationStatus: null,
      activeVerificationFailure: null,
    }),
  }
}

function createExecutionApi(options = {}) {
  const allowHighRisk =
    options.permissionMode === 'full-access' && options.allowHighRisk === true

  return {
    awaitConfirmation: async (message, _abortSignal, decisionOptions) => {
      if (decisionOptions?.approvalRisk === 'high' && !allowHighRisk) {
        throw new Error(`Local CLI blocked high-risk confirmation: ${message}`)
      }
    },
    awaitConfirmationDecision: async (message, _abortSignal, decisionOptions) => {
      const highRisk = decisionOptions?.approvalRisk === 'high'
      return {
        approved: !highRisk || allowHighRisk,
        message: highRisk && !allowHighRisk
          ? `Local CLI blocked high-risk confirmation: ${message}`
          : null,
        autoApproved: !highRisk,
      }
    },
  }
}

function simpleGlobMatch(filePath, glob) {
  const pattern = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '__DSTAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DSTAR__/g, '.*')
  return new RegExp(`^${pattern}$`).test(filePath)
}

function createWorkspaceApi(root, kernel) {
  return {
    getRootPath: () => root,
    runInDirectory: async (_path, action) => action(),
    kernel: async () => kernel,
    prepareMutationWorkspace: async (input) => ({
      approved: true,
      rootPath: root,
      switched: false,
      alreadyAuthorized: true,
      rejectionMessage: null,
      message: `local CLI approved workspace operation: ${input.operation}`,
      autoApproved: true,
      authorizationScope: 'workspace',
    }),
    listFiles: async (options = {}) => kernel.listFiles({
      ...options,
      maxFiles: options.maxFiles ?? options.limit,
    }),
    findFiles: async (options) => {
      const derivedInclude = options.glob
        ? [options.glob]
        : options.extensions?.map((extension) => `**/*.${extension.replace(/^\./, '')}`)
      const entries = await kernel.listFiles({
        path: options.path,
        include: options.include ?? derivedInclude,
        exclude: options.exclude,
        excludeGitignored: options.excludeGitignored,
        recursive: true,
        maxDepth: options.maxDepth ?? 12,
        maxFiles: (options.limit ?? 500) * 8,
      })
      return entries
        .filter((entry) => !options.entryTypes || options.entryTypes.includes(entry.type))
        .filter((entry) => !options.query || entry.path.includes(options.query))
        .filter((entry) => !options.glob || simpleGlobMatch(entry.path, options.glob))
        .filter(
          (entry) =>
            !options.extensions ||
            options.extensions.some((extension) =>
              entry.path.endsWith(`.${extension.replace(/^\./, '')}`)
            )
        )
        .slice(0, options.limit ?? entries.length)
    },
    getProjectInfo: async () => ({
      name: 'workspace-tool-cli',
      version: '0.0.0',
      packageManager: 'bun',
      framework: 'none',
      language: 'typescript',
      scripts: [],
      hasTests: false,
      hasBuild: false,
      hasLint: false,
      hasTypeCheck: false,
    }),
    runVerificationPlan: async () => ({
      ok: true,
      runs: [],
      summary: 'local workspace tool CLI has no verification plan adapter',
    }),
    searchInFiles: async () => [],
    getGitStatus: async () => ({ branch: null, entries: [] }),
    listChangedFiles: async () => [],
    getGitDiff: async () => ({ diff: '', files: [] }),
    runCommand: async (command) => ({
      command,
      exitCode: 0,
      stdout: '',
      stderr: '',
      timedOut: false,
    }),
  }
}

function createToolContext(root, kernel, options = {}) {
  return {
    abortSignal: new AbortController().signal,
    codingSession: createCodingSession(),
    workspace: createWorkspaceApi(root, kernel),
    system: {
      listWorkspaceRoots: () => [{ path: root, active: true, source: 'session' }],
      canStartBackgroundCommands: () => false,
    },
    execution: createExecutionApi(options),
  }
}

function parseToolInput(name, tool, input) {
  const parsed = tool.schema.safeParse(input)
  if (!parsed.success) {
    throw new Error(`${name} schema rejected input: ${parsed.error.message}`)
  }
  return parsed.data
}

function cloneToolOutput(output) {
  try {
    return structuredClone(output)
  } catch {
    return JSON.parse(JSON.stringify(output))
  }
}

function compactReadOutput(output) {
  if (
    !isPlainObject(output) ||
    !isPlainObject(output.snapshot) ||
    !isString(output.content) ||
    !isString(output.snapshot.content)
  ) {
    return output
  }

  const snapshot = { ...output.snapshot }
  delete snapshot.content
  return { ...output, snapshot }
}

function compactSnapshot(snapshot) {
  if (!isPlainObject(snapshot)) return snapshot
  const compacted = { ...snapshot }
  delete compacted.content
  return compacted
}

function compactPatch(patch) {
  if (!isPlainObject(patch)) return patch
  const compacted = { ...patch }
  delete compacted.oldContent
  delete compacted.newContent
  return compacted
}

function compactPrepareEditOutput(output) {
  if (!isPlainObject(output)) return output
  return {
    ...output,
    patches: isArray(output.patches) ? output.patches.map(compactPatch) : output.patches,
    baseSnapshots: isArray(output.baseSnapshots)
      ? output.baseSnapshots.map(compactSnapshot)
      : output.baseSnapshots,
  }
}

const OutputCompactors = {
  [CoreWorkspaceToolNames.prepareEdit]: compactPrepareEditOutput,
  [CoreWorkspaceToolNames.read]: compactReadOutput,
}

function compactToolOutput(name, output, options = {}) {
  if (options.compactOutput === false) return output
  return OutputCompactors[name]?.(output) ?? output
}

function workspaceToolDescriptor(name, tool) {
  return {
    name,
    description: tool.description,
    permissions: tool.permissions,
    capabilities: tool.capabilities ?? null,
    concurrencySafe: tool.isConcurrencySafe ? null : false,
    inputSchema: z.toJSONSchema(tool.schema),
  }
}

function buildWorkspaceToolManifest() {
  return {
    schemaVersion: 1,
    kind: WorkspaceToolManifestKind,
    generatedAt: nowIso(),
    protocol: {
      style: 'local-cli-tools-list',
      note:
        'This surface is for external AI local tool probes. It does not require package.json scripts or the app HTTP gateway. Transaction state is process-local, so prepare/diff/validate/apply chains should use the workflow command.',
    },
    transport: {
      localCli: {
        listCommand: 'bun scripts/self-iteration/ai-local-cli.mjs workspace list --json',
        callCommand:
          'bun scripts/self-iteration/ai-local-cli.mjs workspace call --workspace-root <path> --tool <tool-name> --args-file <json> --json',
        workflowCommand:
          'bun scripts/self-iteration/ai-local-cli.mjs workspace workflow --workspace-root <path> --steps-file <json> --json',
        compactOutput:
          'Default: true. Add --full-output only when the external AI needs exact raw tool payloads.',
      },
    },
    tools: Object.entries(ToolCatalog).map(([name, tool]) => workspaceToolDescriptor(name, tool)),
  }
}

function uniqueSorted(values) {
  return [...new Set(values)].sort()
}

function buildWorkspaceToolCoverage(results) {
  const manifestToolNames = uniqueSorted(Object.keys(ToolCatalog))
  const coveredToolNames = uniqueSorted(results.map((result) => result.name))
  const coveredToolNameSet = new Set(coveredToolNames)
  const missingToolNames = manifestToolNames.filter((name) => !coveredToolNameSet.has(name))

  return {
    manifestToolCount: manifestToolNames.length,
    coveredToolCount: coveredToolNames.length,
    toolCallCount: results.length,
    complete: missingToolNames.isEmpty,
    missingToolNames,
    coveredToolNames,
    manifestToolNames,
  }
}

function buildEditOperationCoverageSummary(coverage) {
  const coveredOperationTypes = uniqueSorted(coverage.map((item) => item.operationType))
  const coveredOperationTypeSet = new Set(coveredOperationTypes)
  const missingOperationTypes = ExpectedEditOperationTypes.filter(
    (operationType) => !coveredOperationTypeSet.has(operationType)
  )

  return {
    expectedOperationCount: ExpectedEditOperationTypes.length,
    coveredOperationCount: coveredOperationTypes.length,
    complete: missingOperationTypes.isEmpty,
    missingOperationTypes,
    coveredOperationTypes,
  }
}

async function createWorkspaceToolRuntime(workspaceRoot, options = {}) {
  const root = resolve(workspaceRoot)
  const kernel = await createWorkspace({
    root,
    providers: { command: createNodeCommandProvider() },
  })
  installApprovalProvider(kernel)
  return {
    root,
    kernel,
    options,
    context: createToolContext(root, kernel, options),
  }
}

async function callWorkspaceTool(runtime, name, input) {
  const tool = ToolCatalog[name]
  if (!tool) {
    throw new Error(`Unknown workspace tool: ${name}`)
  }

  const parsedInput = parseToolInput(name, tool, input ?? {})
  const startedAt = Date.now()
  const output = await withApprovalContext(
    {
      execution: runtime.context.execution,
      abortSignal: runtime.context.abortSignal,
    },
    () => tool.execute(parsedInput, runtime.context)
  )
  return {
    name,
    status: 'passed',
    durationMs: Date.now() - startedAt,
    output: compactToolOutput(name, cloneToolOutput(output), runtime.options),
  }
}

async function runWorkspaceToolCall(workspaceRoot, name, input, options = {}) {
  const runtime = await createWorkspaceToolRuntime(workspaceRoot, options)
  const result = await callWorkspaceTool(runtime, name, input)
  return {
    schemaVersion: 1,
    kind: WorkspaceToolCallKind,
    generatedAt: nowIso(),
    workspaceRoot: runtime.root,
    toolName: name,
    status: result.status,
    durationMs: result.durationMs,
    output: result.output,
  }
}

function readPath(value, path) {
  return path.split('.').reduce((current, segment) => {
    if (!isPresent(current)) return undefined
    return current[segment]
  }, value)
}

function resolveStepReferences(value, resultsById) {
  if (isString(value) && value.startsWith('$steps.')) {
    const [, stepId, ...path] = value.split('.')
    if (!stepId || path.isEmpty) {
      throw new Error(`Invalid workflow step reference: ${value}`)
    }
    return readPath(resultsById[stepId]?.output, path.join('.'))
  }

  if (isArray(value)) {
    return value.map((item) => resolveStepReferences(item, resultsById))
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, resolveStepReferences(child, resultsById)])
    )
  }

  return value
}

function normalizeWorkflowSteps(input) {
  const steps = isArray(input) ? input : input?.steps
  if (!isArray(steps) || steps.isEmpty) {
    throw new Error('Workflow input must be a non-empty array or an object with non-empty steps.')
  }
  return steps.map((step, index) => {
    if (!isPlainObject(step)) {
      throw new Error(`Workflow step ${index + 1} must be an object.`)
    }
    if (!isString(step.id) || step.id.trim().isEmpty) {
      throw new Error(`Workflow step ${index + 1} requires id.`)
    }
    if (!isString(step.tool) || step.tool.trim().isEmpty) {
      throw new Error(`Workflow step ${step.id} requires tool.`)
    }
    return {
      id: step.id.trim(),
      tool: step.tool.trim(),
      args: isPlainObject(step.args) ? step.args : {},
    }
  })
}

async function runWorkspaceToolWorkflow(workspaceRoot, workflowInput, options = {}) {
  const runtime = await createWorkspaceToolRuntime(workspaceRoot, options)
  const steps = normalizeWorkflowSteps(workflowInput)
  const results = []
  const resultsById = {}

  for (const step of steps) {
    const args = resolveStepReferences(step.args, resultsById)
    const result = await callWorkspaceTool(runtime, step.tool, args)
    const record = {
      id: step.id,
      toolName: step.tool,
      status: result.status,
      durationMs: result.durationMs,
      output: result.output,
    }
    results.push(record)
    resultsById[step.id] = record
  }

  return {
    schemaVersion: 1,
    kind: WorkspaceToolWorkflowKind,
    generatedAt: nowIso(),
    workspaceRoot: runtime.root,
    status: 'passed',
    stepCount: results.length,
    results,
  }
}

async function createFixtureWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-workspace-smoke-'))
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'data'), { recursive: true })
  await mkdir(join(root, 'docs'), { recursive: true })
  await writeFile(
    join(root, 'src', 'auth.ts'),
    [
      'export interface Session { token: string }',
      'export function refreshToken(token: string) {',
      "  return token + ':old'",
      '}',
      '',
      'export function loginUser(name: string) {',
      '  return name',
      '}',
      '',
    ].join('\n')
  )
  await writeFile(
    join(root, 'src', 'app.ts'),
    [
      'import { refreshToken } from "./auth"',
      'export function run() {',
      '  return refreshToken("demo")',
      '}',
      '',
    ].join('\n')
  )
  await writeFile(
    join(root, 'src', 'symbols.ts'),
    [
      'export function subject(value: string) {',
      '  return value.toUpperCase()',
      '}',
      '',
      'export function beforeTarget() {',
      '  return "before"',
      '}',
      '',
      'export function afterTarget() {',
      '  return "after"',
      '}',
      '',
    ].join('\n')
  )
  await writeFile(
    join(root, 'src', 'imports.ts'),
    [
      'import { refreshToken } from "./auth";',
      '',
      'export function useRefresh(token: string) {',
      '  return refreshToken(token)',
      '}',
      '',
    ].join('\n')
  )
  await writeFile(join(root, 'src', 'extra.ts'), 'export const extraValue = 1\n')
  await writeFile(join(root, 'data', 'config.json'), '{\n  "name": "smoke",\n  "enabled": false\n}\n')
  await writeFile(join(root, 'docs', 'delete-me.md'), 'delete me\n')
  await writeFile(join(root, 'docs', 'rename-me.md'), 'rename me\n')
  await writeFile(join(root, 'README.md'), '# Workspace Tool Smoke\n\nhello workspace\n')
  return root
}

function buildLargeLogFixture() {
  return Array.from({ length: 70_000 }, (_value, index) => {
    const lineNo = String(index + 1).padStart(5, '0')
    const marker = index === 42_000 ? ' NEEDLE_BOUNDARY_FOR_LARGE_READ' : ''
    return `large-line-${lineNo}${marker} ${'x'.repeat(80)}`
  }).join('\n')
}

function numberedLines(prefix, count) {
  return Array.from({ length: count }, (_value, index) =>
    `${prefix} ${String(index + 1).padStart(3, '0')}`
  ).join('\n')
}

async function createStressWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-workspace-stress-'))
  await mkdir(join(root, 'src'), { recursive: true })
  await mkdir(join(root, 'data'), { recursive: true })
  await mkdir(join(root, 'large'), { recursive: true })
  await mkdir(join(root, 'node_modules'), { recursive: true })
  await writeFile(join(root, 'large', 'huge.log'), `${buildLargeLogFixture()}\n`)
  await writeFile(
    join(root, 'src', 'imprecise.ts'),
    [
      'export const first = "DUPLICATE_TARGET"',
      'export const second = "DUPLICATE_TARGET"',
      '',
    ].join('\n')
  )
  await writeFile(join(root, 'src', 'stale.ts'), 'export const staleValue = "old"\n')
  await writeFile(join(root, 'src', 'large-edit.ts'), `${numberedLines('old high risk line', 120)}\n`)
  await writeFile(join(root, 'src', 'too-large-edit.ts'), `${numberedLines('old too large line', 500)}\n`)
  await writeFile(join(root, 'src', 'rebase.ts'), 'alpha\nbeta\ngamma\n')
  await writeFile(join(root, 'data', 'bad.json'), '{ "enabled": true,\n')
  await writeFile(join(root, '.env'), 'SECRET=old\n')
  await writeFile(join(root, 'binary.bin'), Buffer.from([0, 1, 2, 3, 4, 0, 5]))
  return root
}

async function initializeStressGitWorkspace(root, command) {
  const init = await command.run({
    command: 'git',
    args: ['init'],
    cwd: root,
    timeoutMs: 10_000,
  })
  assert.equal(init.exitCode, 0, init.stderr)
  return {
    initialized: true,
    stdout: init.stdout,
  }
}

async function assertWorkspaceTool(ctx, results, name, input, assertOutput) {
  const runtime = { context: ctx }
  const result = await callWorkspaceTool(runtime, name, input)
  assertOutput(result.output)
  results.push({
    name,
    status: result.status,
    durationMs: result.durationMs,
  })
  return result.output
}

async function callSmokeWorkspaceTool(ctx, name, input) {
  return (await callWorkspaceTool({ context: ctx }, name, input)).output
}

async function callStressWorkspaceTool(ctx, name, input, options = {}) {
  return (await callWorkspaceTool({ context: ctx, options }, name, input)).output
}

async function expectStressFailure(ctx, name, input, errorPattern) {
  try {
    await callStressWorkspaceTool(ctx, name, input)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    assert.match(message, errorPattern)
    return { error: message }
  }
  assert.fail(`${name} should have failed`)
}

async function runStressGit(ctx, args) {
  const kernel = await ctx.workspace.kernel()
  const command = kernel.providers.command
  assert.ok(command, 'stress workspace should expose a command provider')
  const result = await command.run({
    command: 'git',
    args,
    cwd: ctx.workspace.getRootPath(),
    timeoutMs: 10_000,
  })
  assert.equal(result.exitCode, 0, result.stderr)
  return result
}

async function readSmokeFile(ctx, path) {
  return callSmokeWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
    path,
    maxBytes: 80_000,
  })
}

async function resolveSmokeSymbol(ctx, path, symbol) {
  const resolved = await callSmokeWorkspaceTool(ctx, CoreWorkspaceToolNames.resolveTarget, {
    path,
    target: { symbol },
    expectedMatches: 1,
  })
  assert.equal(resolved.status, 'resolved')
  return resolved.target.targetId
}

async function prepareApplyRollbackSmokeOperation(ctx, coverage, spec) {
  const startedAt = Date.now()
  const prepareInput = await spec.prepareInput()
  const prepared = await callSmokeWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, prepareInput)
  assert.ok(prepared.transactionId, `${spec.type} should prepare a transaction`)
  if (spec.diffIncludes) {
    assert.match(prepared.diff, spec.diffIncludes)
  }

  const applied = await callSmokeWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
    transactionId: prepared.transactionId,
  })
  assert.equal(applied.status, 'applied')
  await spec.verifyApplied?.()

  const rolledBack = await callSmokeWorkspaceTool(ctx, CoreWorkspaceToolNames.rollback, {
    transactionId: prepared.transactionId,
  })
  assert.equal(rolledBack.status, 'rolled_back')
  await spec.verifyRolledBack?.()

  coverage.push({
    operationType: spec.type,
    status: 'passed',
    changedFiles: prepared.changedFiles,
    durationMs: Date.now() - startedAt,
  })
}

async function assertUnsupportedSmokeOperation(ctx, coverage, spec) {
  const startedAt = Date.now()
  try {
    await callSmokeWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, await spec.prepareInput())
    assert.fail(`${spec.type} should not be supported by builtin edit strategies`)
  } catch (error) {
    assert.match(error instanceof Error ? error.message : String(error), spec.errorPattern)
    coverage.push({
      operationType: spec.type,
      status: 'unsupported-by-builtin',
      durationMs: Date.now() - startedAt,
    })
  }
}

async function buildWorkspaceEditOperationSpecs(ctx) {
  return [
    {
      type: 'replace_text',
      diffIncludes: /:matrix/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'src/auth.ts')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: 'src/auth.ts',
                oldText: "return token + ':old'",
                newText: "return token + ':matrix'",
              },
              reason: 'edit operation matrix covers replace_text',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/auth.ts')).content, /:matrix/)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'src/auth.ts')).content, /:old/)
      },
    },
    {
      type: 'delete_text',
      diffIncludes: /hello workspace/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'README.md')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'delete_text',
                path: 'README.md',
                oldText: 'hello workspace',
              },
              reason: 'edit operation matrix covers delete_text',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'README.md')).content, /hello workspace/)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'README.md')).content, /hello workspace/)
      },
    },
    {
      type: 'insert_text',
      diffIncludes: /insert_text marker/,
      prepareInput: async () => ({
        operations: [
          {
            targetId: await resolveSmokeSymbol(ctx, 'src/auth.ts', {
              name: 'loginUser',
              kind: 'function',
            }),
            operation: {
              type: 'insert_text',
              position: 'before',
              text: '// insert_text marker\n',
            },
            reason: 'edit operation matrix covers insert_text',
          },
        ],
      }),
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/auth.ts')).content, /insert_text marker/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'src/auth.ts')).content, /insert_text marker/)
      },
    },
    {
      type: 'insert_text_at_anchor',
      diffIncludes: /anchor marker/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'src/auth.ts')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'insert_text_at_anchor',
                path: 'src/auth.ts',
                anchorText: 'export function loginUser',
                position: 'before',
                text: '// anchor marker\n',
                expectedMatches: 1,
              },
              reason: 'edit operation matrix covers insert_text_at_anchor',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/auth.ts')).content, /anchor marker/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'src/auth.ts')).content, /anchor marker/)
      },
    },
    {
      type: 'append_text',
      diffIncludes: /append marker/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'README.md')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'append_text',
                path: 'README.md',
                text: '\nappend marker\n',
              },
              reason: 'edit operation matrix covers append_text',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'README.md')).content, /append marker/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'README.md')).content, /append marker/)
      },
    },
    {
      type: 'prepend_text',
      diffIncludes: /prepend marker/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'README.md')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'prepend_text',
                path: 'README.md',
                text: 'prepend marker\n',
              },
              reason: 'edit operation matrix covers prepend_text',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'README.md')).content, /^prepend marker/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'README.md')).content, /^prepend marker/)
      },
    },
    {
      type: 'create_file',
      diffIncludes: /created by matrix/,
      prepareInput: async () => ({
        confirmRisk: true,
        operations: [
          {
            operation: {
              type: 'create_file',
              path: 'docs/created-by-matrix.md',
              content: 'created by matrix\n',
            },
            reason: 'edit operation matrix covers create_file',
          },
        ],
      }),
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'docs/created-by-matrix.md')).content, /created by matrix/)
      },
      verifyRolledBack: async () => {
        assert.equal((await readSmokeFile(ctx, 'docs/created-by-matrix.md')).snapshot.exists, false)
      },
    },
    {
      type: 'delete_file',
      diffIncludes: /delete me/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'docs/delete-me.md')
        return {
          baseRevision: read.snapshot.revision,
          confirmRisk: true,
          operations: [
            {
              operation: {
                type: 'delete_file',
                path: 'docs/delete-me.md',
              },
              reason: 'edit operation matrix covers delete_file',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.equal((await readSmokeFile(ctx, 'docs/delete-me.md')).snapshot.exists, false)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'docs/delete-me.md')).content, /delete me/)
      },
    },
    {
      type: 'rename_file',
      diffIncludes: /rename me/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'docs/rename-me.md')
        return {
          baseRevision: read.snapshot.revision,
          confirmRisk: true,
          operations: [
            {
              operation: {
                type: 'rename_file',
                from: 'docs/rename-me.md',
                to: 'docs/renamed-by-matrix.md',
              },
              reason: 'edit operation matrix covers rename_file',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.equal((await readSmokeFile(ctx, 'docs/rename-me.md')).snapshot.exists, false)
        assert.match((await readSmokeFile(ctx, 'docs/renamed-by-matrix.md')).content, /rename me/)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'docs/rename-me.md')).content, /rename me/)
        assert.equal((await readSmokeFile(ctx, 'docs/renamed-by-matrix.md')).snapshot.exists, false)
      },
    },
    {
      type: 'replace_symbol',
      diffIncludes: /toLowerCase/,
      prepareInput: async () => ({
        operations: [
          {
            targetId: await resolveSmokeSymbol(ctx, 'src/symbols.ts', {
              name: 'subject',
              kind: 'function',
            }),
            operation: {
              type: 'replace_symbol',
              replacement: [
                'export function subject(value: string) {',
                '  return value.toLowerCase()',
                '}',
              ].join('\n'),
            },
            reason: 'edit operation matrix covers replace_symbol',
          },
        ],
      }),
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/symbols.ts')).content, /toLowerCase/)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'src/symbols.ts')).content, /toUpperCase/)
      },
    },
    {
      type: 'insert_before_symbol',
      diffIncludes: /beforeInserted/,
      prepareInput: async () => ({
        operations: [
          {
            targetId: await resolveSmokeSymbol(ctx, 'src/symbols.ts', {
              name: 'beforeTarget',
              kind: 'function',
            }),
            operation: {
              type: 'insert_before_symbol',
              text: 'export const beforeInserted = true\n\n',
            },
            reason: 'edit operation matrix covers insert_before_symbol',
          },
        ],
      }),
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/symbols.ts')).content, /beforeInserted/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'src/symbols.ts')).content, /beforeInserted/)
      },
    },
    {
      type: 'insert_after_symbol',
      diffIncludes: /afterInserted/,
      prepareInput: async () => ({
        operations: [
          {
            targetId: await resolveSmokeSymbol(ctx, 'src/symbols.ts', {
              name: 'afterTarget',
              kind: 'function',
            }),
            operation: {
              type: 'insert_after_symbol',
              text: '\n\nexport const afterInserted = true',
            },
            reason: 'edit operation matrix covers insert_after_symbol',
          },
        ],
      }),
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/symbols.ts')).content, /afterInserted/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'src/symbols.ts')).content, /afterInserted/)
      },
    },
    {
      type: 'add_import',
      diffIncludes: /extraValue/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'src/imports.ts')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'add_import',
                path: 'src/imports.ts',
                module: './extra',
                named: ['extraValue'],
              },
              reason: 'edit operation matrix covers add_import',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'src/imports.ts')).content, /extraValue/)
      },
      verifyRolledBack: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'src/imports.ts')).content, /extraValue/)
      },
    },
    {
      type: 'remove_import',
      diffIncludes: /refreshToken/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'src/imports.ts')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'remove_import',
                path: 'src/imports.ts',
                module: './auth',
              },
              reason: 'edit operation matrix covers remove_import',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.doesNotMatch((await readSmokeFile(ctx, 'src/imports.ts')).content, /import \{ refreshToken \}/)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'src/imports.ts')).content, /import \{ refreshToken \}/)
      },
    },
    {
      type: 'json_patch',
      diffIncludes: /enabled/,
      prepareInput: async () => {
        const read = await readSmokeFile(ctx, 'data/config.json')
        return {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'json_patch',
                path: 'data/config.json',
                patches: [{ op: 'replace', path: '/enabled', value: true }],
              },
              reason: 'edit operation matrix covers json_patch',
            },
          ],
        }
      },
      verifyApplied: async () => {
        assert.match((await readSmokeFile(ctx, 'data/config.json')).content, /"enabled": true/)
      },
      verifyRolledBack: async () => {
        assert.match((await readSmokeFile(ctx, 'data/config.json')).content, /"enabled": false/)
      },
    },
  ]
}

async function runWorkspaceEditOperationMatrix(ctx) {
  const coverage = []
  for (const spec of await buildWorkspaceEditOperationSpecs(ctx)) {
    await prepareApplyRollbackSmokeOperation(ctx, coverage, spec)
  }

  await assertUnsupportedSmokeOperation(ctx, coverage, {
    type: 'custom',
    errorPattern: /No patch strategy|unsupported|NOT_SUPPORTED/i,
    prepareInput: async () => ({
      confirmRisk: true,
      operations: [
        {
          operation: {
            type: 'custom',
            payload: { smoke: true },
          },
          reason: 'custom requires a registered adapter strategy and is not a builtin operation',
        },
      ],
    }),
  })

  return coverage
}

async function runWorkspaceToolSmoke() {
  const root = await createFixtureWorkspace()
  const kernel = await createWorkspace({
    root,
    providers: { command: createNodeCommandProvider() },
  })
  installApprovalProvider(kernel)
  const ctx = createToolContext(root, kernel, {
    permissionMode: 'full-access',
    allowHighRisk: true,
  })
  const results = []
  let editOperationCoverage = []

  try {
    const status = await assertWorkspaceTool(ctx, results, CoreWorkspaceToolNames.status, {}, (output) => {
      assert.equal(output.root, root)
    })
    assert.ok(status.plugins.length >= 1)

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.listFiles,
      { path: 'src', limit: 20 },
      (output) => {
        assert.ok(output.entries.some((entry) => entry.path === 'src/auth.ts'))
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.listFiles,
      { path: 'src', query: 'auth', entryTypes: ['file'], maxDepth: 4, limit: 20 },
      (output) => {
        assert.equal(output.mode, 'find')
        assert.ok(output.entries.some((entry) => entry.path === 'src/auth.ts'))
      }
    )

    const read = await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.read,
      { path: 'src/auth.ts', range: { startLine: 1, endLine: 20 }, maxChars: 20_000 },
      (output) => {
        assert.match(output.content, /refreshToken/)
        assert.ok(output.snapshot.revision)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.search,
      { query: 'refreshToken', path: 'src', maxResults: 10 },
      (output) => {
        assert.ok(output.hits.length >= 1)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.symbols,
      { path: 'src/auth.ts' },
      (output) => {
        assert.ok(output.some((symbol) => symbol.name === 'refreshToken'))
      }
    )

    const resolved = await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.resolveTarget,
      {
        path: 'src/auth.ts',
        target: { symbol: { name: 'refreshToken', kind: 'function' } },
        expectedMatches: 1,
      },
      (output) => {
        assert.equal(output.status, 'resolved')
      }
    )

    const evidence = await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.buildEvidence,
      {
        target: { targetId: resolved.target.targetId },
        include: { symbols: true, imports: true },
        editScope: { paths: ['src/auth.ts'] },
      },
      (output) => {
        assert.ok(output.evidenceId)
      }
    )

    const prepared = await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.prepareEdit,
      {
        evidenceId: evidence.evidenceId,
        baseRevision: read.snapshot.revision,
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src/auth.ts',
              oldText: "return token + ':old'",
              newText: "return token + ':new'",
            },
            reason: 'workspace smoke verifies transaction prepare',
          },
        ],
      },
      (output) => {
        assert.match(output.diff, /:new/)
        assert.ok(output.transactionId)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.diff,
      { transactionId: prepared.transactionId },
      (output) => {
        assert.match(output.diff, /:new/)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.validate,
      {
        transactionId: prepared.transactionId,
        postconditions: [{ type: 'changed_files_allowlist', value: ['src/auth.ts'] }],
      },
      (output) => {
        assert.equal(output.ok, true)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.applyEdit,
      { transactionId: prepared.transactionId },
      (output) => {
        assert.equal(output.status, 'applied')
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.read,
      { path: 'src/auth.ts', range: { startLine: 1, endLine: 20 }, maxChars: 20_000 },
      (output) => {
        assert.match(output.content, /:new/)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.rollback,
      { transactionId: prepared.transactionId },
      (output) => {
        assert.equal(output.status, 'rolled_back')
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.read,
      { path: 'src/auth.ts', range: { startLine: 1, endLine: 20 }, maxChars: 20_000 },
      (output) => {
        assert.match(output.content, /:old/)
      }
    )

    await assertWorkspaceTool(
      ctx,
      results,
      CoreWorkspaceToolNames.runBatch,
      {
        concurrency: 2,
        tasks: [
          {
            id: 'read-auth',
            type: 'read',
            input: { path: 'src/auth.ts', range: { startLine: 1, endLine: 20 }, maxBytes: 20_000 },
          },
          {
            id: 'search-login',
            type: 'search',
            input: { query: 'loginUser', root: 'src', maxResults: 10 },
          },
          {
            id: 'resolve-login',
            type: 'resolve',
            input: {
              path: 'src/auth.ts',
              target: { symbol: { name: 'loginUser', kind: 'function' } },
              expectedMatches: 1,
            },
            dependsOn: ['read-auth'],
          },
        ],
      },
      (output) => {
        assert.equal(output.ok, true)
        assert.equal(output.results.length, 3)
      }
    )

    editOperationCoverage = await runWorkspaceEditOperationMatrix(ctx)
    const toolCoverage = buildWorkspaceToolCoverage(results)
    const editOperationSummary = buildEditOperationCoverageSummary(editOperationCoverage)

    return {
      schemaVersion: 1,
      kind: WorkspaceToolSmokeKind,
      generatedAt: nowIso(),
      workspaceRoot: root,
      status: 'passed',
      toolCoverage,
      toolCallCount: results.length,
      toolCount: toolCoverage.coveredToolCount,
      editOperationCount: editOperationCoverage.length,
      editOperationSummary,
      editOperationCoverage,
      results,
    }
  } catch (error) {
    const toolCoverage = buildWorkspaceToolCoverage(results)
    const editOperationSummary = buildEditOperationCoverageSummary(editOperationCoverage)
    return {
      schemaVersion: 1,
      kind: WorkspaceToolSmokeKind,
      generatedAt: nowIso(),
      workspaceRoot: root,
      status: 'failed',
      toolCoverage,
      toolCallCount: results.length,
      toolCount: toolCoverage.coveredToolCount,
      editOperationCount: editOperationCoverage.length,
      editOperationSummary,
      editOperationCoverage,
      results,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

async function runStressScenario(report, spec) {
  const startedAt = Date.now()
  try {
    const details = await spec.run()
    report.scenarios.push({
      id: spec.id,
      category: spec.category,
      expectation: spec.expectFailure ? 'failure' : 'success',
      status: spec.expectFailure ? 'failed' : 'passed',
      durationMs: Date.now() - startedAt,
      details: details ?? null,
      ...(spec.expectFailure ? { error: 'Scenario unexpectedly passed.' } : {}),
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const expected = !!spec.expectFailure && (!spec.errorPattern || spec.errorPattern.test(message))
    report.scenarios.push({
      id: spec.id,
      category: spec.category,
      expectation: spec.expectFailure ? 'failure' : 'success',
      status: expected ? 'passed-expected-failure' : 'failed',
      durationMs: Date.now() - startedAt,
      error: message,
    })
  }
}

function summarizeStressScenarios(scenarios) {
  const passed = scenarios.filter((scenario) =>
    scenario.status === 'passed' || scenario.status === 'passed-expected-failure'
  )
  const failed = scenarios.filter((scenario) => scenario.status === 'failed')
  const expectedFailures = scenarios.filter((scenario) => scenario.status === 'passed-expected-failure')

  return {
    scenarioCount: scenarios.length,
    passedCount: passed.length,
    failedCount: failed.length,
    expectedFailureCount: expectedFailures.length,
    ok: failed.isEmpty,
    failedScenarioIds: failed.map((scenario) => scenario.id),
  }
}

async function buildWorkspaceToolStressScenarios(ctx) {
  return [
    {
      id: 'schema.unbounded-read-rejected',
      category: 'schema',
      expectFailure: true,
      errorPattern: /禁止无界返回|schema rejected/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
        path: 'src/imprecise.ts',
      }),
    },
    {
      id: 'schema.path-discovery-requires-depth',
      category: 'schema',
      expectFailure: true,
      errorPattern: /maxDepth|schema rejected/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.listFiles, {
        query: 'src',
        limit: 10,
      }),
    },
    {
      id: 'preflight.broad-search-needs-model-confirmation',
      category: 'preflight',
      run: async () => {
        const output = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.search, {
          query: 'large-line-',
          maxResults: 3,
          excludeGitignored: false,
        })
        assert.equal(output.status, 'needs_model_confirmation')
        assert.equal(output.confirmField, 'confirmRisk')
        return {
          advisoryCodes: output.advisories.map((item) => item.code),
        }
      },
    },
    {
      id: 'large.bounded-read-over-full-read-limit',
      category: 'large-file',
      run: async () => {
        const output = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
          path: 'large/huge.log',
          range: { startLine: 42_001, endLine: 42_003 },
          maxChars: 20_000,
        })
        assert.match(output.content, /NEEDLE_BOUNDARY_FOR_LARGE_READ/)
        assert.equal(output.range.startLine, 42_001)
        return {
          size: output.snapshot.size,
          range: output.range,
          truncated: output.truncated,
        }
      },
    },
    {
      id: 'large.search-truncates-with-explicit-limit',
      category: 'large-file',
      run: async () => {
        const output = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.search, {
          query: 'large-line-',
          path: 'large',
          maxResults: 3,
        })
        assert.equal(output.hits.length, 3)
        assert.equal(output.truncated, true)
        return {
          hitCount: output.hits.length,
          truncated: output.truncated,
        }
      },
    },
    {
      id: 'imprecise.ambiguous-replace-text',
      category: 'imprecise-edit',
      expectFailure: true,
      errorPattern: /AMBIGUOUS_TARGET|expected 1 match/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src/imprecise.ts',
              oldText: 'DUPLICATE_TARGET',
              newText: 'REPLACED',
            },
            reason: 'stress ambiguous model edit',
          },
        ],
      }),
    },
    {
      id: 'imprecise.missing-old-text',
      category: 'imprecise-edit',
      expectFailure: true,
      errorPattern: /TARGET_NOT_FOUND|found 0/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src/imprecise.ts',
              oldText: 'TEXT_THAT_DOES_NOT_EXIST',
              newText: 'REPLACED',
            },
            reason: 'stress missing oldText',
          },
        ],
      }),
    },
    {
      id: 'imprecise.insert-without-target',
      category: 'imprecise-edit',
      expectFailure: true,
      errorPattern: /loaded text snapshot|requires a loaded text snapshot|NOT_SUPPORTED/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
        operations: [
          {
            operation: {
              type: 'insert_text',
              position: 'before',
              text: '// missing target\n',
            },
            reason: 'stress missing target for insert_text',
          },
        ],
      }),
    },
    {
      id: 'concurrency.stale-base-revision-rejected',
      category: 'concurrency',
      expectFailure: true,
      errorPattern: /BASE_REVISION_MISMATCH|File revision changed/i,
      run: async () => {
        const read = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
          path: 'src/stale.ts',
          range: { startLine: 1, endLine: 5 },
          maxChars: 10_000,
        })
        await writeFile(join(ctx.workspace.getRootPath(), 'src', 'stale.ts'), 'export const staleValue = "outside"\n')
        return callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: 'src/stale.ts',
                oldText: '"old"',
                newText: '"new"',
              },
              reason: 'stress stale base revision',
            },
          ],
        })
      },
    },
    {
      id: 'concurrency.rebase-friendly-apply',
      category: 'concurrency',
      run: async () => {
        const read = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
          path: 'src/rebase.ts',
          range: { startLine: 1, endLine: 10 },
          maxChars: 10_000,
        })
        const replaceTx = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: 'src/rebase.ts',
                oldText: 'beta',
                newText: 'BETA',
              },
              reason: 'stress rebase-friendly replace',
            },
          ],
        })
        const appendTx = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          baseRevision: read.snapshot.revision,
          operations: [
            {
              operation: {
                type: 'append_text',
                path: 'src/rebase.ts',
                text: 'delta\n',
              },
              reason: 'stress same-file intervening edit',
            },
          ],
        })
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: appendTx.transactionId,
        })
        const applied = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: replaceTx.transactionId,
        })
        assert.deepEqual(applied.rebasedFiles, ['src/rebase.ts'])
        const after = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
          path: 'src/rebase.ts',
          range: { startLine: 1, endLine: 10 },
          maxChars: 10_000,
        })
        assert.match(after.content, /BETA/)
        assert.match(after.content, /delta/)
        return {
          rebasedFiles: applied.rebasedFiles,
        }
      },
    },
    {
      id: 'limits.too-many-changed-lines',
      category: 'limits',
      expectFailure: true,
      errorPattern: /Too many changed lines|SCOPE_VIOLATION/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
        confirmRisk: true,
        operations: [
          {
            operation: {
              type: 'replace_text',
              path: 'src/too-large-edit.ts',
              oldText: numberedLines('old too large line', 500),
              newText: numberedLines('new too large line', 500),
            },
            reason: 'stress transaction changed-lines limit',
          },
        ],
      }),
    },
    {
      id: 'limits.too-many-changed-files',
      category: 'limits',
      expectFailure: true,
      errorPattern: /Too many changed files|SCOPE_VIOLATION/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
        confirmRisk: true,
        operations: Array.from({ length: 11 }, (_value, index) => ({
          operation: {
            type: 'create_file',
            path: `generated/file-${index + 1}.txt`,
            content: `file ${index + 1}\n`,
          },
          reason: 'stress changed files limit',
        })),
      }),
    },
    {
      id: 'risk.high-risk-apply-rollback',
      category: 'risk',
      run: async () => {
        const prepared = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: 'src/large-edit.ts',
                oldText: numberedLines('old high risk line', 120),
                newText: numberedLines('new high risk line', 120),
              },
              reason: 'stress high-risk edit is allowed inside an opened workspace',
            },
          ],
        })
        assert.equal(prepared.risk, 'high')
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: prepared.transactionId,
        })
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.rollback, {
          transactionId: prepared.transactionId,
        })
        return {
          risk: prepared.risk,
          changedLines: prepared.changedLines,
        }
      },
    },
    {
      id: 'git.created-file-intent-to-add',
      category: 'git',
      run: async () => {
        const prepared = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          operations: [
            {
              operation: {
                type: 'create_file',
                path: 'src/git-created.ts',
                content: 'export const gitCreated = true\n',
              },
              reason: 'stress git tracking for newly created workspace files',
            },
          ],
        })
        const applied = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: prepared.transactionId,
        })
        assert.deepEqual(applied.gitTrackedFiles, ['src/git-created.ts'])
        const status = await runStressGit(ctx, [
          'status',
          '--short',
          '--untracked-files=all',
          '--',
          'src/git-created.ts',
        ])
        assert.match(status.stdout, /src\/git-created\.ts/)
        const rollback = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.rollback, {
          transactionId: prepared.transactionId,
        })
        assert.deepEqual(rollback.gitUntrackedFiles, ['src/git-created.ts'])
        const afterRollback = await runStressGit(ctx, [
          'status',
          '--short',
          '--untracked-files=all',
          '--',
          'src/git-created.ts',
        ])
        assert.equal(afterRollback.stdout.trim(), '')
        return {
          gitTrackedFiles: applied.gitTrackedFiles,
          gitUntrackedFiles: rollback.gitUntrackedFiles,
        }
      },
    },
    {
      id: 'policy.workspace-internal-env-edit-allowed',
      category: 'policy',
      run: async () => {
        const first = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: '.env',
                oldText: 'SECRET=old',
                newText: 'SECRET=new',
              },
              reason: 'stress opened workspace does not apply path risk tiers',
            },
          ],
        })
        assert.equal(first.status, 'needs_model_confirmation')
        const prepared = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          confirmRisk: true,
          operations: [
            {
              operation: {
                type: 'replace_text',
                path: '.env',
                oldText: 'SECRET=old',
                newText: 'SECRET=new',
              },
              reason: 'stress opened workspace does not apply path risk tiers',
            },
          ],
        })
        const applyPreflight = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: prepared.transactionId,
        })
        assert.equal(applyPreflight.status, 'needs_model_confirmation')
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: prepared.transactionId,
          confirmRisk: true,
        })
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.rollback, {
          transactionId: prepared.transactionId,
        })
        return {
          risk: prepared.risk,
          changedFiles: prepared.changedFiles,
          preflightStatus: first.status,
        }
      },
    },
    {
      id: 'policy.workspace-internal-node-modules-write-allowed',
      category: 'policy',
      run: async () => {
        const first = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          operations: [
            {
              operation: {
                type: 'create_file',
                path: 'node_modules/generated-by-stress.txt',
                content: 'workspace internal write\n',
              },
              reason: 'stress opened workspace write policy',
            },
          ],
        })
        assert.equal(first.status, 'needs_model_confirmation')
        const prepared = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
          confirmRisk: true,
          operations: [
            {
              operation: {
                type: 'create_file',
                path: 'node_modules/generated-by-stress.txt',
                content: 'workspace internal write\n',
              },
              reason: 'stress opened workspace write policy',
            },
          ],
        })
        const applyPreflight = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: prepared.transactionId,
        })
        assert.equal(applyPreflight.status, 'needs_model_confirmation')
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.applyEdit, {
          transactionId: prepared.transactionId,
          confirmRisk: true,
        })
        await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.rollback, {
          transactionId: prepared.transactionId,
        })
        return {
          changedFiles: prepared.changedFiles,
          preflightStatus: first.status,
        }
      },
    },
    {
      id: 'binary.read-returns-snapshot-only',
      category: 'binary',
      run: async () => {
        const output = await callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.read, {
          path: 'binary.bin',
          maxChars: 1000,
        })
        assert.equal(output.snapshot.isBinary, true)
        assert.equal(output.content, undefined)
        return {
          size: output.snapshot.size,
          isBinary: output.snapshot.isBinary,
        }
      },
    },
    {
      id: 'json.invalid-json-before-patch',
      category: 'json',
      expectFailure: true,
      errorPattern: /Invalid JSON before patch|VALIDATION_FAILED/i,
      run: () => callStressWorkspaceTool(ctx, CoreWorkspaceToolNames.prepareEdit, {
        operations: [
          {
            operation: {
              type: 'json_patch',
              path: 'data/bad.json',
              patches: [{ op: 'replace', path: '/enabled', value: false }],
            },
            reason: 'stress invalid JSON failure',
          },
        ],
      }),
    },
  ]
}

async function runWorkspaceToolStress() {
  const root = await createStressWorkspace()
  const command = createNodeCommandProvider()
  const git = await initializeStressGitWorkspace(root, command)
  const kernel = await createWorkspace({
    root,
    providers: { command },
  })
  installApprovalProvider(kernel)
  const lowRiskCtx = createToolContext(root, kernel, {
    permissionMode: 'low-risk-auto',
    allowHighRisk: false,
  })
  const report = {
    schemaVersion: 1,
    kind: WorkspaceToolStressKind,
    generatedAt: nowIso(),
    workspaceRoot: root,
    git,
    status: 'passed',
    scenarios: [],
  }

  for (const scenario of await buildWorkspaceToolStressScenarios(lowRiskCtx)) {
    await runStressScenario(report, scenario)
  }

  const summary = summarizeStressScenarios(report.scenarios)
  report.summary = summary
  report.status = summary.ok ? 'passed' : 'failed'
  return report
}

async function cleanupWorkspaceToolSmoke(report, options = {}) {
  if (!options.keep) {
    await rm(report.workspaceRoot, { recursive: true, force: true })
  }
}

async function cleanupWorkspaceToolStress(report, options = {}) {
  if (!options.keep) {
    await rm(report.workspaceRoot, { recursive: true, force: true })
  }
}

export {
  buildWorkspaceToolManifest,
  cleanupWorkspaceToolSmoke,
  cleanupWorkspaceToolStress,
  CoreWorkspaceToolNames,
  runWorkspaceToolCall,
  runWorkspaceToolSmoke,
  runWorkspaceToolStress,
  runWorkspaceToolWorkflow,
  ToolCatalog,
  WorkspaceToolCallKind,
  WorkspaceToolManifestKind,
  WorkspaceToolSmokeKind,
  WorkspaceToolStressKind,
  WorkspaceToolWorkflowKind,
}
