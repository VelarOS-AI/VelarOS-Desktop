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
  ReadInput,
  ValidateInput,
} from '@velaros/workspace'
import { WorkspaceError } from '@velaros/workspace'
import type { VelaTool } from '../../ToolTypes'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineRecursiveTraversalInput,
  requiredResultLimit,
  ToolInputBoundMessages,
} from '../../utils/ToolInputBoundHelper'
import { codingToolHelper } from '../utils/CodingToolHelper'
import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation, runWithDirectory } from '../coding/CodingToolHelpers'
import { withApprovalContext } from '../../../domain/workspace/WorkspaceApprovalContext'

const BASE_REVISION_MISMATCH_AGENT_HINT =
  ' Hint: call velaros_workspace_read again with range/maxBytes bounds, then prepare a new edit transaction using snapshot.revision from that read (do not reuse stale revisions).'

function augmentRevisionMismatchMessage(error: unknown): void {
  if (!(error instanceof WorkspaceError) || error.reason !== 'BASE_REVISION_MISMATCH') {
    return
  }
  error.message = `${error.message}${BASE_REVISION_MISMATCH_AGENT_HINT}`
  error.suggestedNextAction ??=
    'Re-read impacted paths via velaros_workspace_read and rebuild velaros_workspace_prepare_edit with fresh base revisions.'
}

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

/** velaros_workspace_read — single canonical read tool (one file or batch). */
const workspaceRead: VelaTool<{
  cwd?: string
  path?: string
  paths?: string[]
  range?: { startLine?: number; endLine?: number; startOffset?: number; endOffset?: number }
  baseRevision?: string
  maxBytes?: number
  maxChars?: number
}> = {
  description:
    'Read text from the workspace kernel. Returns snapshot.revision for edit anchoring. ' +
    'Use either path (single file) or paths (batch, same range/max applied to each file). ' +
    'You MUST bound output with range.endLine and/or maxBytes or maxChars (e.g. maxChars 200000 for a large whole file).',
  schema: z
    .object({
      cwd: z.string().optional().describe('Optional subdirectory or absolute path under the workspace root'),
      path: z.string().min(1).optional().describe('Relative file path when reading one file'),
      paths: z
        .array(z.string().min(1))
        .min(1)
        .max(20)
        .optional()
        .describe('Batch relative paths; mutually exclusive with path'),
      range: z
        .object({
          startLine: optionalReadStartLine('Optional 1-based start line'),
          endLine: optionalReadEndLine('Optional 1-based end line'),
          startOffset: z.number().int().optional(),
          endOffset: z.number().int().optional(),
        })
        .optional(),
      baseRevision: z
        .string()
        .optional()
        .describe('Expected revision (single-file reads only); fails if the file changed'),
      maxBytes: z
        .number()
        .int()
        .positive()
        .max(5 * 1024 * 1024)
        .optional()
        .describe('UTF-8 byte cap after line slicing'),
      maxChars: optionalReadMaxChars(
        500_000,
        'Character cap (applied as maxBytes); use with large files instead of unbounded reads'
      ),
    })
    .superRefine((value, ctx) => {
      const hasPath = !!value.path?.trim()
      const hasPaths = !!value.paths?.length
      if (hasPath === hasPaths) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: 'Provide exactly one of path or paths',
        })
      }
      if (hasPaths && value.baseRevision) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baseRevision'],
          message: 'baseRevision is only supported when reading a single path',
        })
      }
      const endLine = value.range?.endLine
      if (
        typeof value.range?.startLine === 'number' &&
        typeof endLine === 'number' &&
        value.range.startLine > endLine
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['range', 'endLine'],
          message: ToolInputBoundMessages.lineRangeOrder,
        })
      }
      const hasBound =
        typeof endLine === 'number' ||
        typeof value.maxBytes === 'number' ||
        typeof value.maxChars === 'number'
      if (!hasBound) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxBytes'],
          message:
            'Provide range.endLine and/or maxBytes or maxChars so the read cannot return an unbounded payload',
        })
      }
    }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const maxBytes = input.maxBytes ?? input.maxChars
    const range = input.range as ReadInput['range']
    try {
      const readOne = async () => {
        const kernel = await requireKernel(ctx)
        if (input.paths?.length) {
          const files = await Promise.all(
            input.paths.map((path) =>
              kernel.read({
                path,
                range,
                maxBytes,
              })
            )
          )
          return {
            rootPath: ctx.workspace.getRootPath(),
            count: files.length,
            files,
          }
        }
        return kernel.read({
          path: input.path!,
          range,
          maxBytes,
          baseRevision: input.baseRevision,
        })
      }
      return await runWithDirectory(ctx, input.cwd, readOne)
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      throw error
    }
  },
}

/** velaros_workspace_search — single canonical content search tool. */
const workspaceSearch: VelaTool<{
  cwd?: string
  query: string
  regex?: boolean
  caseSensitive?: boolean
  maxResults?: number
  glob?: string
  extensions?: string[]
  path?: string
}> = {
  description:
    'Search file contents in the workspace kernel (text/symbol adapters). Read-only. ' +
    'Returns ranked hits with path, line range, snippet, and file revision. ' +
    'Use glob and/or extensions to narrow scope; path limits the subtree root.',
  schema: z.object({
    cwd: z.string().optional().describe('Optional subdirectory under the workspace root'),
    query: z.string().min(1).describe('Plain text or regex pattern'),
    regex: z.boolean().optional().describe('Treat query as a regular expression'),
    caseSensitive: z.boolean().optional().describe('Case-sensitive match (default true for text mode)'),
    maxResults: z.number().int().positive().max(500).optional().describe('Maximum hits across the workspace'),
    glob: z.string().optional().describe('Glob filter such as *.ts or **/*.spec.ts'),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('File extensions to include, e.g. ts, tsx (maps to **/*.ext globs)'),
    path: z
      .string()
      .optional()
      .describe('Relative directory root to search under (subtree only)'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const extGlobs = (input.extensions ?? []).map((ext) => `**/*.${ext.replace(/^\./, '')}`)
    const include = [...(input.glob ? [input.glob] : []), ...extGlobs]
    return runWithDirectory(ctx, input.cwd, async () => {
      const kernel = await requireKernel(ctx)
      const result = await kernel.search({
        query: input.query,
        regex: input.regex,
        maxResults: input.maxResults,
        include: include.length ? include : undefined,
        root: input.path,
        caseSensitive: input.caseSensitive,
      })
      return result.truncated
        ? {
            ...result,
            hint:
              'Results were truncated (hit cap); narrow glob/path/extensions or raise maxResults. Prefer tighter scopes before paging manually.',
          }
        : result
    })
  },
}

/** velaros_workspace_list_files — list directory entries or discover paths by name/glob/extension. */
const workspaceListFiles: VelaTool<{
  cwd?: string
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit: number
  query?: string
  glob?: string
  extensions?: string[]
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
}> = {
  description:
    'List or discover paths in the workspace. Without query/glob/extensions this lists a directory ' +
    '(optionally recursive). With filters it searches for matching file/directory paths under path. ' +
    'Always pass limit; pass maxDepth whenever recursive is true or when using filters.',
  schema: z
    .object({
      cwd: z.string().optional(),
      path: z.string().optional().describe('Starting directory relative to workspace root; default "."'),
      recursive: z.boolean().optional(),
      maxDepth: z.number().int().positive().max(12).optional(),
      limit: requiredResultLimit(500, 'Maximum entries to return'),
      query: z.string().optional(),
      glob: z.string().min(1).optional(),
      extensions: z.array(z.string().min(1)).max(20).optional(),
      entryTypes: z.array(z.enum(['file', 'directory'])).max(2).optional(),
      pathMatchMode: z.enum(['contains', 'exact', 'fuzzy']).optional(),
    })
    .superRefine(refineRecursiveTraversalInput)
    .superRefine((value, ctx) => {
      const hasFilters = !!(value.query?.trim() || value.glob?.trim() || value.extensions?.length)
      if (hasFilters && typeof value.maxDepth !== 'number') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxDepth'],
          message: 'maxDepth is required when using query, glob, or extensions filters',
        })
      }
    }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const hasFilters = !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length)

    return runWithDirectory(ctx, input.cwd, async () => {
      if (hasFilters) {
        const entries = await ctx.workspace.findFiles({
          query: input.query,
          path: input.path,
          glob: input.glob,
          limit: input.limit * 8,
          maxDepth: input.maxDepth ?? 12,
          entryTypes: input.entryTypes,
          pathMatchMode: input.pathMatchMode,
          extensions: input.extensions,
        })
        const mapped = entries.map((entry) => ({ path: entry.path, type: entry.type }))
        const { results, truncated } = codingToolHelper.limitResults(mapped, 20)
        return {
          rootPath: ctx.workspace.getRootPath(),
          mode: 'find' as const,
          count: entries.length,
          truncated,
          entries: results,
        }
      }

      const entriesWithSentinel = await ctx.workspace.listFiles({
        path: input.path,
        recursive: input.recursive,
        maxDepth: input.maxDepth,
        limit: input.limit + 1,
      })
      const truncated = entriesWithSentinel.length > input.limit
      const slice = truncated ? entriesWithSentinel.slice(0, input.limit) : entriesWithSentinel
      return {
        rootPath: ctx.workspace.getRootPath(),
        mode: 'list' as const,
        count: slice.length,
        truncated,
        entries: slice.map((entry) => ({ path: entry.path, type: entry.type })),
      }
    })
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
      try {
        const kernel = await requireKernel(ctx)
        return await kernel.prepareEdit(input as unknown as PrepareEditInput)
      } catch (error) {
        augmentRevisionMismatchMessage(error)
        throw error
      }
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
    try {
      return await withApprovalContext(
        {
          execution: ctx.execution,
          abortSignal: ctx.abortSignal,
        },
        () => kernel.applyEdit(input),
      )
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      throw error
    }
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
  velaros_workspace_list_files: workspaceListFiles,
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
