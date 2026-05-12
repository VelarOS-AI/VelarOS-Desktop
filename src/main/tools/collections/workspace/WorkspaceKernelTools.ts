/**
 * WorkspaceKernelTools
 *
 * VelaTool wrappers for the @velaros/workspace kernel's 12 agent operations.
 * These replace the legacy CodingEditTools / CodingAdvancedEditTools /
 * FuzzyPatchTools / CodeSymbolTools with the kernel's native transaction model.
 *
 * Transaction model:
 *   1. velaros_workspace_prepare_edit  — stage operations, get diff, no writes yet
 *   2. velaros_workspace_validate      — (optional) run validators on the transaction
 *   3. velaros_workspace_apply_edit    — commit writes after revision + lock checks
 *   4. velaros_workspace_rollback      — undo an applied transaction
 *
 * All descriptions are in English per the codebase convention for LLM-facing strings.
 */
import { z } from 'zod'
import type {
  BatchInput,
  BuildEvidencePackInput,
  PrepareEditInput,
  ValidateInput,
} from '@velaros/workspace'
import type { VelaTool } from '../../ToolTypes'
import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation, runWithDirectory } from '../coding/CodingToolHelpers'
import { withApprovalContext } from '../../../domain/workspace/WorkspaceApprovalContext'

// ---------------------------------------------------------------------------
// Helper: extract kernel from context and assert workspace auth for writes
// ---------------------------------------------------------------------------

type Ctx = Parameters<VelaTool<Record<string, never>>['execute']>[1]

async function requireKernel(ctx: Ctx) {
  return ctx.workspace.kernel()
}

// ---------------------------------------------------------------------------
// Read / inspect tools
// ---------------------------------------------------------------------------

/** velaros_workspace_status */
const workspaceStatus: VelaTool<Record<string, never>> = {
  description:
    'Return the current workspace kernel status: installed plugins, registered validators, ' +
    'active file locks, pending/applied transaction counts, and adapter list. ' +
    'Useful for debugging workspace configuration or verifying that plugins are active.',
  schema: z.object({}),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.status()
  },
}

/** velaros_workspace_read */
const workspaceRead: VelaTool<{
  path: string
  range?: { startLine?: number; endLine?: number; startOffset?: number; endOffset?: number }
  baseRevision?: string
}> = {
  description:
    'Read a file from the workspace. Returns the content, the snapshot revision (used to ' +
    'anchor subsequent edits), and redacted markers if secret redaction is active. ' +
    'Use `range` to read a line window instead of the full file.',
  schema: z.object({
    path: z.string().min(1).describe('File path relative to the workspace root'),
    range: z
      .object({
        startLine: z.number().int().optional(),
        endLine: z.number().int().optional(),
        startOffset: z.number().int().optional(),
        endOffset: z.number().int().optional(),
      })
      .optional(),
    baseRevision: z.string().optional().describe('Expected revision; read will fail if stale'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.read(input)
  },
}

/** velaros_workspace_search */
const workspaceSearch: VelaTool<{
  query: string
  regex?: boolean
  maxResults?: number
  glob?: string
}> = {
  description:
    'Search the workspace using text or symbol adapters. Safe for broad exploration — ' +
    'does not modify files. Returns ranked hits with path, line range, and a snippet.',
  schema: z.object({
    query: z.string().min(1).describe('Search query; supports plain text or regex'),
    regex: z.boolean().optional().describe('Treat query as a regular expression'),
    maxResults: z.number().int().optional().describe('Maximum number of hits to return'),
    glob: z.string().optional().describe('Limit search to files matching this glob pattern'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.search(input)
  },
}

/** velaros_workspace_symbols */
const workspaceSymbols: VelaTool<{ path: string }> = {
  description:
    'List code symbols (functions, classes, variables, types) extracted from a file by the ' +
    'registered adapters (TypeScript, JS/TS, tree-sitter, LSP). ' +
    'Use this before velaros_workspace_resolve_target to locate the exact symbol to edit.',
  schema: z.object({
    path: z.string().min(1).describe('File path relative to the workspace root'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.listSymbols(input.path)
  },
}

/** velaros_workspace_resolve_target */
const workspaceResolveTarget: VelaTool<{
  path: string
  target?: {
    symbol?: { name: string; kind?: string; container?: string }
    range?: { startLine?: number; endLine?: number }
    text?: string
  }
  expectedMatches?: number
}> = {
  description:
    'Resolve a user or model target (symbol name, line range, or text anchor) into a versioned ' +
    'targetId. Use the returned targetId in velaros_workspace_prepare_edit operations instead of ' +
    'raw line numbers — this ensures the edit is stable even if the file was modified since reading.',
  schema: z.object({
    path: z.string().min(1).describe('File path relative to the workspace root'),
    target: z
      .object({
        symbol: z
          .object({
            name: z.string(),
            kind: z.string().optional(),
            container: z.string().optional(),
          })
          .optional(),
        range: z
          .object({
            startLine: z.number().int().optional(),
            endLine: z.number().int().optional(),
          })
          .optional(),
        text: z.string().optional(),
      })
      .optional(),
    expectedMatches: z.number().int().optional(),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.resolveTarget(input)
  },
}

/** velaros_workspace_build_evidence */
const workspaceBuildEvidence: VelaTool<{
  task?: { description?: string; goal?: string }
  target?: { targetId?: string; path?: string }
  include?: { symbols?: boolean; imports?: boolean; callers?: boolean }
  editScope?: { paths?: string[] }
}> = {
  description:
    'Build a compact versioned EvidencePack from a resolved target. The pack bundles the ' +
    'relevant code context (symbol, surrounding code, imports) needed for an accurate edit. ' +
    'Pass the evidenceId to velaros_workspace_prepare_edit for best patch quality.',
  schema: z.object({
    task: z
      .object({
        description: z.string().optional(),
        goal: z.string().optional(),
      })
      .optional(),
    target: z
      .object({
        targetId: z.string().optional(),
        path: z.string().optional(),
      })
      .optional(),
    include: z
      .object({
        symbols: z.boolean().optional(),
        imports: z.boolean().optional(),
        callers: z.boolean().optional(),
      })
      .optional(),
    editScope: z.object({ paths: z.array(z.string()).optional() }).optional(),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.buildEvidencePack(input as BuildEvidencePackInput)
  },
}

// ---------------------------------------------------------------------------
// Mutation tools — require workspace authorisation
// ---------------------------------------------------------------------------

/** velaros_workspace_prepare_edit */
const workspacePrepareEdit: VelaTool<{
  operations: Array<{
    operation: Record<string, unknown>
    targetId?: string
    constraints?: Record<string, unknown>
    reason?: string
  }>
  evidenceId?: string
  baseRevision?: string
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    'Stage one or more edit operations as a transaction and return the full diff. ' +
    'Does NOT write any files — call velaros_workspace_apply_edit to commit. ' +
    '\n\nSupported operation types:\n' +
    '  • replace_text    — replace unique text (oldText → newText); use for precise edits\n' +
    '  • replace_symbol  — replace an entire function/class by symbol name\n' +
    '  • insert_text     — insert text before/after an anchor\n' +
    '  • delete_text     — delete a unique text span\n' +
    '  • create_file     — create a new file (use overwrite:true to overwrite)\n' +
    '  • delete_file     — delete a file\n' +
    '  • rename_file     — move/rename a file\n' +
    '  • add_import      — add an import statement (deduplicated)\n' +
    '  • remove_import   — remove an import statement\n' +
    '  • json_patch      — apply RFC 6902 JSON Patch operations\n' +
    '\nPass evidenceId from velaros_workspace_build_evidence for higher patch accuracy. ' +
    'Use dryRun:true to inspect the diff without staging a real transaction.',
  schema: z.object({
    operations: z
      .array(
        z.object({
          operation: z.record(z.string(), z.unknown()).describe('The edit operation object'),
          targetId: z.string().optional().describe('Resolved target ID from velaros_workspace_resolve_target'),
          constraints: z.record(z.string(), z.unknown()).optional(),
          reason: z.string().optional(),
        }),
      )
      .min(1),
    evidenceId: z.string().optional(),
    baseRevision: z.string().optional().describe(
      'Expected file revision from a prior read. If the file on disk has a different revision, ' +
      'the operation is rejected with BASE_REVISION_MISMATCH. Always pass the revision from your ' +
      'most recent velaros_workspace_read to detect external changes.'
    ),
    dryRun: z.boolean().optional().default(false),
    cwd: z.string().optional().describe('Optional working directory override'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, ...input }, ctx) => {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'prepare edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    return runWithDirectory(ctx, cwd, async () => {
      const kernel = await requireKernel(ctx)
      return kernel.prepareEdit(input as unknown as PrepareEditInput)
    })
  },
}

/**
 * velaros_workspace_apply_edit
 *
 * 注意：这里没有再调 prepareWorkspaceMutation——授权检查在
 * `workspace_prepare_edit` 阶段已经发生（一次 transaction 在 prepare 时确认
 * 即可，apply 不应再次打断用户）。withApprovalContext 负责把 execution/
 * abort 信号注入到 kernel 内部的细粒度审批（例如 diff 二次确认）。
 */
const workspaceApplyEdit: VelaTool<{ transactionId: string }> = {
  description:
    'Apply a prepared transaction. Writes all staged file changes after passing revision ' +
    'checks (no one else modified the files since prepareEdit) and per-file lock acquisition. ' +
    'For high-risk edits, the user is prompted once during velaros_workspace_prepare_edit (diff review); ' +
    'apply_edit does not ask again for the same transaction. ' +
    'Returns the list of changed files and their new revision hashes.',
  schema: z.object({
    transactionId: z
      .string()
      .min(1)
      .describe('Transaction ID returned by velaros_workspace_prepare_edit'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return withApprovalContext(
      {
        execution: ctx.execution,
        abortSignal: ctx.abortSignal,
      },
      () => kernel.applyEdit(input),
    )
  },
}

/** velaros_workspace_validate */
const workspaceValidate: VelaTool<{
  transactionId?: string
  paths?: string[]
  postconditions?: Array<{ type: string; value: unknown }>
}> = {
  description:
    'Validate a staged transaction or a set of paths using the registered validators ' +
    '(TypeScript syntax, ESLint, Prettier, tsc, custom commands). ' +
    'Call this between velaros_workspace_prepare_edit and velaros_workspace_apply_edit to ' +
    'verify the edit is safe before writing. Returns per-validator diagnostics.',
  schema: z.object({
    transactionId: z.string().optional().describe('Validate a specific staged transaction'),
    paths: z.array(z.string()).optional().describe('Validate specific file paths'),
    postconditions: z
      .array(z.object({ type: z.string(), value: z.unknown() }))
      .optional()
      .describe('Additional postconditions to check'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.validate(input as ValidateInput)
  },
}

/**
 * velaros_workspace_rollback
 *
 * 回滚已应用事务。语义上是“撤销”操作而非新增写入，因此当前实现选择不再调用
 * prepareWorkspaceMutation 弹出确认——但仍依赖 kernel 内部的事务状态校验，
 * 只有 status='applied' 的事务才能回滚成功。
 */
const workspaceRollback: VelaTool<{ transactionId: string }> = {
  description:
    'Roll back an applied transaction, restoring all affected files to their pre-transaction ' +
    'state using the stored patch history. Only transactions with status "applied" can be ' +
    'rolled back. Returns the list of restored files.',
  schema: z.object({
    transactionId: z
      .string()
      .min(1)
      .describe('Transaction ID of a previously applied transaction'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.rollback(input)
  },
}

/** velaros_workspace_diff */
const workspaceDiff: VelaTool<{ transactionId?: string }> = {
  description:
    'Return the unified diff for a staged or applied transaction. ' +
    'Useful for reviewing changes before applying, or inspecting what was changed.',
  schema: z.object({
    transactionId: z.string().optional().describe('Transaction ID to inspect'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.diff(input)
  },
}

/**
 * velaros_workspace_run_batch
 *
 * 把多个 kernel 操作组织成 DAG 并按依赖顺序运行。这里同样依赖 batch 中包含的
 * prepare/apply 任务在自身路径上完成审批；外层不再统一弹一次工作区授权，
 * 由 kernel 在每个写任务前根据 withApprovalContext 注入的执行环境处理。
 */
const workspaceRunBatch: VelaTool<{
  tasks: Array<{
    id: string
    type: string
    input: Record<string, unknown>
    dependsOn?: string[]
  }>
  concurrency?: number
  atomic?: boolean
}> = {
  description:
    'Execute a DAG of workspace tasks (read / search / resolve / prepare / apply / validate) ' +
    'with bounded concurrency. Dependency edges ensure correct ordering. ' +
    'Set atomic:true to roll back all applied tasks if any task fails. ' +
    'Ideal for multi-file refactors where multiple independent edits can be parallelised.',
  schema: z.object({
    tasks: z
      .array(
        z.object({
          id: z.string().describe('Unique task identifier within this batch'),
          type: z.string().describe('Task type: read | search | resolve | prepare | apply | validate'),
          input: z.record(z.string(), z.unknown()).describe('Task-specific input'),
          dependsOn: z.array(z.string()).optional().describe('IDs of tasks that must complete first'),
        }),
      )
      .min(1),
    concurrency: z.number().int().optional().describe('Max concurrent tasks (default: 4)'),
    atomic: z.boolean().optional().describe('Roll back all on failure'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return withApprovalContext(
      {
        execution: ctx.execution,
        abortSignal: ctx.abortSignal,
      },
      () => kernel.runBatch(input as unknown as BatchInput),
    )
  },
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export const workspaceKernelTools = {
  velaros_workspace_status: workspaceStatus,
  velaros_workspace_read: workspaceRead,
  velaros_workspace_search: workspaceSearch,
  velaros_workspace_symbols: workspaceSymbols,
  velaros_workspace_resolve_target: workspaceResolveTarget,
  velaros_workspace_build_evidence: workspaceBuildEvidence,
  velaros_workspace_prepare_edit: workspacePrepareEdit,
  velaros_workspace_apply_edit: workspaceApplyEdit,
  velaros_workspace_validate: workspaceValidate,
  velaros_workspace_rollback: workspaceRollback,
  velaros_workspace_diff: workspaceDiff,
  velaros_workspace_run_batch: workspaceRunBatch,
}
