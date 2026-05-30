/**
 * Workspace kernel tools。
 *
 * 这里把 @velaros/workspace 内核能力包装成 VelaTool，替代旧的 CodingEditTools /
 * CodingAdvancedEditTools / FuzzyPatchTools / CodeSymbolTools，统一走内核事务模型。
 *
 * 内核事务编辑流程：
 *   1. 准备编辑 —— 暂存操作、生成 diff，不写盘
 *   2. 校验 ——（可选）对事务暂存内容运行校验器
 *   3. 应用编辑 —— 通过 revision 与锁检查后写入
 *   4. 一步提交 —— 准备、校验，通过后应用
 *   5. 回滚 —— 撤销已应用的事务
 *
 * 本模块面向模型的工具描述和 schema `.describe()` 文案统一使用中文。
 */
import { type z } from 'zod'

import { executeWorkspaceRead, executeWorkspaceRunBatch } from '@velaros/workspace'

import { executeCommitEditWithGating } from './commitGating'
import type {
  WorkspaceAmendEditInput,
  WorkspaceCommitEditInput,
  WorkspacePrepareEditInput,
} from './KernelToolShared'
import {
  applyWorkspaceToolDescriptionDetail,
  buildWorkspaceFileTree,
  combineWorkspaceDiffResults,
  normalizeWorkspacePrepareEditGuided,
  normalizeWorkspacePrepareEditPreset,
  resolveWorkspaceSearchExcludes,
  toolDescription,
  WorkspaceAmendEditSchema,
  WorkspaceCommitEditSchema,
  WorkspacePrepareEditGuidedSchema,
  WorkspacePrepareEditPresetSchema,
  WorkspacePrepareEditSchema,
  WorkspaceReadCapability,
  WorkspaceToolDescriptionDetail,
  WorkspaceTransactionAmendCapability,
  WorkspaceTransactionApplyCapability,
  WorkspaceTransactionBatchCapability,
  WorkspaceTransactionCommitCapability,
  WorkspaceTransactionInspectCapability,
  WorkspaceTransactionPrepareCapability,
  WorkspaceTransactionRollbackCapability,
  WorkspaceTransactionValidateCapability,
  wsTool,
} from './KernelToolShared'
import { codingToolHelper } from './Tool'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { VelaTool } from './Types'
import {
  desktopApplyEditSchema,
  desktopBuildEvidenceSchema,
  desktopDiffSchema,
  desktopListFilesSchema,
  desktopReadSchema,
  desktopResolveTargetSchema,
  desktopRollbackSchema,
  desktopRunBatchSchema,
  desktopSearchSchema,
  desktopStatSchema,
  desktopSymbolsSchema,
  desktopValidateSchema,
  workspaceDesktopInputSchemas,
} from './workspaceDesktopExtensions'
import { defineDesktopWorkspaceTool } from './workspaceKernelToolAdapter'

// ---------------------------------------------------------------------------
// Read / inspect tools
// ---------------------------------------------------------------------------

/** velaros_workspace_status */
const workspaceStatus: VelaTool<Record<string, never>> = defineDesktopWorkspaceTool(wsTool.status, {
  schema: workspaceDesktopInputSchemas[wsTool.status],
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  middleware: { action: wsTool.status },
  execute: async ({ kernel }) => kernel.status(),
})

/** 统一的工作区读取工具：单文件读取也走 paths 数组。 */
const workspaceRead: VelaTool<z.infer<typeof desktopReadSchema>> = defineDesktopWorkspaceTool(
  wsTool.read,
  {
    schema: desktopReadSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.read,
      directory: true,
      revisionMismatchHints: true,
      normalizeErrors: { extra: (input) => ({ paths: toOptional(input.paths) }) },
    },
    execute: async ({ input, ctx, kernel }) =>
      executeWorkspaceRead(
        kernel,
        {
          paths: input.paths,
          range: input.range,
          maxBytes: input.maxBytes,
          maxChars: input.maxChars,
          baseRevisions: input.baseRevisions,
          trust: input.trust,
        },
        { rootPath: ctx.workspace.getRootPath() }
      ),
  }
)

/** velaros_workspace_file_stat */
const workspaceFileStat: VelaTool<z.infer<typeof desktopStatSchema>> = defineDesktopWorkspaceTool(
  wsTool.stat,
  {
    schema: desktopStatSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.stat,
      directory: true,
      normalizeErrors: { extra: (input) => ({ path: input.path }) },
    },
    execute: async ({ input, kernel }) => kernel.stat({ path: input.path }),
  }
)

/** velaros_workspace_search — 唯一正文搜索工具。 */
const workspaceSearch: VelaTool<z.infer<typeof desktopSearchSchema>> = defineDesktopWorkspaceTool(
  wsTool.search,
  {
    schema: desktopSearchSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.search,
      directory: true,
      discoveryPreflight: (input) => input,
    },
    execute: async ({ input, ctx, kernel }) => {
      const extGlobs = (input.extensions ?? []).map((ext) => `**/*.${ext.replace(/^\./, '')}`)
      const include = [...(input.glob ? [input.glob] : []), ...extGlobs]
      const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
      const result = await kernel.search({
        query: input.query,
        regex: input.regex,
        maxResults: input.maxResults,
        include: optionalWhen(!include.isEmpty, include),
        exclude,
        excludeGitignored: input.excludeGitignored,
        root: input.path,
        caseSensitive: input.caseSensitive,
      })
      const decorated = attachSystemToolSuggestion(result, ctx)
      return decorated.truncated
        ? {
            ...decorated,
            hint: '结果已截断（触达条数上限）；请收窄 glob/path/extensions 或增大 maxResults，优先缩小范围再分页手工搜。',
          }
        : decorated
    },
  }
)

/** velaros_workspace_list_files — list directory entries or discover paths by name/glob/extension. */
const workspaceListFiles: VelaTool<z.infer<typeof desktopListFilesSchema>> =
  defineDesktopWorkspaceTool(wsTool.listFiles, {
    schema: desktopListFilesSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.listFiles,
      directory: true,
      discoveryPreflight: (input) => ({
        ...input,
        recursive:
          input.recursive ||
          !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length),
      }),
    },
    execute: async ({ input, ctx }) => {
      const hasFilters = !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length)
      const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
      const view = input.view ?? 'flat'

      if (hasFilters) {
        const {
          confirmRisk: _confirmRisk,
          cwd: _cwd,
          exclude: _exclude,
          excludePresets: _excludePresets,
          limit: _limit,
          maxDepth: _maxDepth,
          recursive: _recursive,
          view: _view,
          ...discoveryInput
        } = input
        void _confirmRisk
        void _cwd
        void _exclude
        void _excludePresets
        void _limit
        void _maxDepth
        void _recursive
        void _view
        const entries = await ctx.workspace.findFiles({
          ...discoveryInput,
          exclude,
          limit: input.limit * 8,
          maxDepth: input.maxDepth ?? 12,
        })
        const mapped = entries.map((entry) => ({ path: entry.path, type: entry.type }))
        const { results, truncated } = codingToolHelper.limitResults(mapped, input.limit)
        return {
          rootPath: ctx.workspace.getRootPath(),
          mode: 'find' as const,
          view,
          count: results.length,
          truncated,
          ...(view === 'tree'
            ? { tree: buildWorkspaceFileTree(results, input.path) }
            : { entries: results }),
        }
      }

      const entriesWithSentinel = await ctx.workspace.listFiles({
        path: input.path,
        include: input.include,
        exclude,
        excludeGitignored: input.excludeGitignored,
        recursive: input.recursive,
        maxDepth: input.maxDepth,
        limit: input.limit + 1,
      })
      const truncated = entriesWithSentinel.length > input.limit
      const slice = truncated ? entriesWithSentinel.slice(0, input.limit) : entriesWithSentinel
      return {
        rootPath: ctx.workspace.getRootPath(),
        mode: 'list' as const,
        view,
        count: slice.length,
        truncated,
        ...(view === 'tree'
          ? { tree: buildWorkspaceFileTree(slice, input.path) }
          : { entries: slice.map((entry) => ({ path: entry.path, type: entry.type })) }),
      }
    },
  })

/** velaros_workspace_symbols */
const workspaceSymbols: VelaTool<z.infer<typeof desktopSymbolsSchema>> = defineDesktopWorkspaceTool(
  wsTool.symbols,
  {
    schema: desktopSymbolsSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.symbols,
      normalizeErrors: { extra: (input) => ({ path: input.path }) },
    },
    execute: async ({ input, kernel }) => kernel.listSymbols(input.path),
  }
)

/** velaros_workspace_resolve_target */
const workspaceResolveTarget: VelaTool<z.infer<typeof desktopResolveTargetSchema>> =
  defineDesktopWorkspaceTool(wsTool.resolveTarget, {
    schema: desktopResolveTargetSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.resolveTarget,
      normalizeErrors: { extra: (input) => ({ path: input.path }) },
    },
    execute: async ({ input, kernel }) => kernel.resolveTarget(input),
  })

/** velaros_workspace_build_evidence */
const workspaceBuildEvidence: VelaTool<z.infer<typeof desktopBuildEvidenceSchema>> =
  defineDesktopWorkspaceTool(wsTool.buildEvidence, {
    schema: desktopBuildEvidenceSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceReadCapability,
    isConcurrencySafe: () => true,
    middleware: { action: wsTool.buildEvidence, directory: true },
    execute: async ({ input, kernel }) => {
      const { cwd: _cwd, ...evidenceInput } = input
      void _cwd
      return kernel.buildEvidencePack(evidenceInput)
    },
  })

/** velaros_workspace_prepare_edit */
const workspacePrepareEdit: VelaTool<WorkspacePrepareEditInput> = defineDesktopWorkspaceTool(
  wsTool.prepareEdit,
  {
    schema: WorkspacePrepareEditSchema,
    surfaces: {
      preset: {
        description: toolDescription({
          categoryId: 'workspace-edit',
          description: '准备一个简单 replace_text 编辑事务。',
          suitable: ['只需要把文件中的唯一旧文本替换为新文本。'],
          forbidden: ['不要用于符号、import、JSON 或多操作编辑。'],
          usage: ['传 path、oldText、newText；可传 baseRevision。'],
          examples: [
            'preset({ path: "src/a.ts", oldText: "return false", newText: "return true" })。',
          ],
          notes: ['只生成 diff，不写盘。'],
        }),
        schema: WorkspacePrepareEditPresetSchema,
        normalize: normalizeWorkspacePrepareEditPreset,
      },
      guided: {
        description: toolDescription({
          categoryId: 'workspace-edit',
          description: '准备常用文本或文件编辑事务。',
          suitable: ['需要常见 replace、delete、anchor insert、append、prepend 或 create_file。'],
          forbidden: ['不要用于符号、import、JSON 或 custom 高级操作。'],
          usage: ['传 edits；每项选择对应 type 字段。'],
          examples: [
            'guided({ edits: [{ type: "append_text", path: "CHANGELOG.md", text: "\\n- Fix.\\n" }] })。',
          ],
          notes: ['高级操作切换 direct 或 expert。'],
        }),
        schema: WorkspacePrepareEditGuidedSchema,
        normalize: normalizeWorkspacePrepareEditGuided,
      },
      expert: {
        description: toolDescription({
          categoryId: 'workspace-edit',
          description: '准备完整 workspace kernel 编辑事务。',
          suitable: ['需要 targetId、constraints、evidenceId、符号、import、JSON 或 custom 编辑。'],
          forbidden: ['不要在简单替换时过度使用复杂 operation。'],
          usage: ['传 operations；每项包含 operation 和可选 targetId。'],
          examples: [
            'expert({ operations: [{ operation: { type: "add_import", path: "src/a.ts", module: "./b", named: ["B"] } }] })。',
          ],
          notes: ['完整能力仍只暂存事务，不写盘。'],
        }),
        schema: WorkspacePrepareEditSchema,
      },
    },
    permissions: ['fs:read', 'fs:write'],
    capabilities: WorkspaceTransactionPrepareCapability,
    isConcurrencySafe: () => false,
    middleware: {
      action: wsTool.prepareEdit,
      mutation: { operation: 'prepare edit transaction' },
      editPreflight: (input) => input,
      directory: true,
      revisionMismatchHints: 'prepare',
    },
    execute: async ({ input, kernel }) => {
      const { cwd: _cwd, confirmRisk: _confirmRisk, ...prepareInput } = input
      void _cwd
      void _confirmRisk
      const prepared = await kernel.prepareEdit(prepareInput)
      if (input.dryRun && prepared?.transactionId) {
        kernel.discardTransaction(prepared.transactionId)
        const { transactionId: _discardedTxId, ...preview } = prepared
        void _discardedTxId
        return { ...preview, dryRun: true, discarded: true }
      }
      return prepared
    },
  }
)

/** velaros_workspace_amend_edit */
const workspaceAmendEdit: VelaTool<WorkspaceAmendEditInput> = defineDesktopWorkspaceTool(
  wsTool.amendEdit,
  {
    schema: WorkspaceAmendEditSchema,
    permissions: ['fs:read', 'fs:write'],
    capabilities: WorkspaceTransactionAmendCapability,
    isConcurrencySafe: () => false,
    middleware: {
      action: wsTool.amendEdit,
      editPreflight: (input) => ({
        confirmRisk: input.confirmRisk,
        operations: input.operations,
      }),
      revisionMismatchHints: 'prepare',
      normalizeErrors: { extra: (input) => ({ transactionId: input.transactionId }) },
    },
    execute: async ({ input, kernel }) => {
      const { confirmRisk: _confirmRisk, ...amendInput } = input
      void _confirmRisk
      return kernel.amendEdit(amendInput)
    },
  }
)

const workspaceApplyEdit: VelaTool<z.infer<typeof desktopApplyEditSchema>> =
  defineDesktopWorkspaceTool(wsTool.applyEdit, {
    schema: desktopApplyEditSchema,
    permissions: ['fs:read', 'fs:write'],
    capabilities: WorkspaceTransactionApplyCapability,
    isConcurrencySafe: () => false,
    middleware: {
      action: wsTool.applyEdit,
      transactionPreflight: true,
      approval: true,
      normalizeErrors: { extra: (input) => ({ transactionId: input.transactionId }) },
    },
    execute: async ({ input, kernel }) => kernel.applyEdit({ transactionId: input.transactionId }),
  })

/** velaros_workspace_commit_edit */
const workspaceCommitEdit: VelaTool<WorkspaceCommitEditInput> = defineDesktopWorkspaceTool(
  wsTool.commitEdit,
  {
    schema: WorkspaceCommitEditSchema,
    permissions: ['fs:read', 'fs:write'],
    capabilities: WorkspaceTransactionCommitCapability,
    isConcurrencySafe: () => false,
    middleware: {
      action: wsTool.commitEdit,
      mutation: { operation: 'commit edit transaction' },
      editPreflight: (input) => ({
        confirmRisk: input.confirmRisk,
        operations: input.operations,
      }),
      directory: true,
    },
    execute: async ({ input, ctx, kernel }) => {
      const shouldAutoApply = input.autoApply ?? true
      const shouldAutoFix = input.autoFix ?? true
      const splitMode = input.split ?? 'auto'
      return executeCommitEditWithGating({
        kernel,
        ctx,
        input,
        shouldAutoApply,
        shouldAutoFix,
        splitMode,
      })
    },
  }
)

/** velaros_workspace_validate */
const workspaceValidate: VelaTool<z.infer<typeof desktopValidateSchema>> =
  defineDesktopWorkspaceTool(wsTool.validate, {
    schema: desktopValidateSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceTransactionValidateCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.validate,
      normalizeErrors: {
        extra: (input) => ({
          transactionId: toOptional(input.transactionId),
          paths: toOptional(input.paths),
        }),
      },
    },
    execute: async ({ input, ctx, kernel }) => {
      const result = await kernel.validate(input)
      return attachSystemToolSuggestion(result, ctx)
    },
  })

/**
 * velaros_workspace_rollback
 *
 * 回滚已应用事务。语义上是“撤销”操作而非新增写入，因此当前实现选择不再调用
 * prepareWorkspaceMutation 弹出确认——但仍依赖 kernel 内部的事务状态校验，
 * 只有 status='applied' 的事务才能回滚成功。
 */
const workspaceRollback: VelaTool<z.infer<typeof desktopRollbackSchema>> =
  defineDesktopWorkspaceTool(wsTool.rollback, {
    schema: desktopRollbackSchema,
    permissions: ['fs:read', 'fs:write'],
    capabilities: WorkspaceTransactionRollbackCapability,
    isConcurrencySafe: () => false,
    middleware: {
      action: wsTool.rollback,
      normalizeErrors: { extra: (input) => ({ transactionId: input.transactionId }) },
    },
    execute: async ({ input, kernel }) => kernel.rollback(input),
  })

/** velaros_workspace_diff */
const workspaceDiff: VelaTool<z.infer<typeof desktopDiffSchema>> = defineDesktopWorkspaceTool(
  wsTool.diff,
  {
    schema: desktopDiffSchema,
    permissions: ['fs:read'],
    capabilities: WorkspaceTransactionInspectCapability,
    isConcurrencySafe: () => true,
    middleware: {
      action: wsTool.diff,
      normalizeErrors: {
        extra: (input) => ({ transactionId: toOptional(input.transactionId) }),
      },
    },
    execute: async ({ input, kernel }) => {
      if (input.sessionTransactionIds && !input.sessionTransactionIds.isEmpty) {
        const results = await Promise.all(
          input.sessionTransactionIds.map((transactionId) => kernel.diff({ transactionId }))
        )
        return combineWorkspaceDiffResults(results)
      }
      return kernel.diff({ transactionId: input.transactionId })
    },
  }
)

/**
 * velaros_workspace_run_batch
 *
 * 把多个 kernel 操作组织成 DAG 并按依赖顺序运行。这里同样依赖 batch 中包含的
 * prepare/apply 任务在自身路径上完成审批；外层不再统一弹一次工作区授权，
 * 由 kernel 在每个写任务前根据 withApprovalContext 注入的执行环境处理。
 */
const workspaceRunBatch: VelaTool<z.infer<typeof desktopRunBatchSchema>> =
  defineDesktopWorkspaceTool(wsTool.runBatch, {
    schema: desktopRunBatchSchema,
    permissions: ['fs:read', 'fs:write'],
    capabilities: WorkspaceTransactionBatchCapability,
    isConcurrencySafe: () => false,
    middleware: {
      action: wsTool.runBatch,
      approval: true,
    },
    execute: async ({ input, ctx, kernel }) =>
      executeWorkspaceRunBatch(kernel, input, {
        rootPath: ctx.workspace.getRootPath(),
      }),
  })

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const rawWorkspaceKernelTools = {
  [wsTool.status]: workspaceStatus,
  [wsTool.read]: workspaceRead,
  [wsTool.stat]: workspaceFileStat,
  [wsTool.search]: workspaceSearch,
  [wsTool.listFiles]: workspaceListFiles,
  [wsTool.symbols]: workspaceSymbols,
  [wsTool.resolveTarget]: workspaceResolveTarget,
  [wsTool.buildEvidence]: workspaceBuildEvidence,
  [wsTool.prepareEdit]: workspacePrepareEdit,
  [wsTool.amendEdit]: workspaceAmendEdit,
  [wsTool.commitEdit]: workspaceCommitEdit,
  [wsTool.applyEdit]: workspaceApplyEdit,
  [wsTool.validate]: workspaceValidate,
  [wsTool.rollback]: workspaceRollback,
  [wsTool.diff]: workspaceDiff,
  [wsTool.runBatch]: workspaceRunBatch,
}

const workspaceKernelTools = applyWorkspaceToolDescriptionDetail(
  rawWorkspaceKernelTools,
  WorkspaceToolDescriptionDetail
)
export { workspaceKernelTools }
