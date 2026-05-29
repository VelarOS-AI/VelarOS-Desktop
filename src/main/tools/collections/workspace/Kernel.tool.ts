/**
 * WorkspaceKernelTools。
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
import { z } from 'zod'

import {
  isNumber,
} from '@velaros/core/typeGuards'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineRecursiveTraversalInput,
  requiredResultLimit,
  ToolInputBoundMessages,
} from '@velaros/core/utils/ToolInputBounds'
import type {
  ApplyResult,
  BatchInput,
  BuildEvidencePackInput,
  FixResult,
  PreparedTransaction,
  ValidateInput,
  ValidationResult,
} from '@velaros/workspace'
import { toErrorObject, WorkspaceError } from '@velaros/workspace'
import { withApprovalContext } from '@velaros/workspace/velaros'

import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import type { CommitEditPreparedGroup, WorkspaceAmendEditInput, WorkspaceCommitEditInput, WorkspacePrepareEditInput, WorkspaceSearchExcludePreset } from './KernelTools'
import { applyWorkspaceToolDescriptionDetail, augmentPrepareEditSnapshotHints, augmentRevisionMismatchMessage, buildDiscoveryPreflight, buildEditPreflight, buildModelPreflightResult, buildModelReviewResult, buildToolErrorResult, buildWorkspaceFileTree, combineWorkspaceDiffResults, flattenApplyResult, modelVisibleErrorDiagnostic, modelVisibleErrorMessage, normalizeWorkspacePrepareEditGuided, normalizeWorkspacePrepareEditPreset, parameterDescription, preflightToModelReview, readWorkspacePaths, requireKernel, resolveCommitValidationChecks, resolveWorkspaceSearchExcludes, runWorkspaceTool, splitCommitOperations, summarizeCommitGroup, summarizePreparedTransaction, toolDescription, transactionPreflightAdvisories, transactionRequiresModelReview, uniqueValues, workspaceAllowUnboundedParam, WorkspaceAmendEditSchema, workspaceBaseRevisionsParam, workspaceCaseSensitiveParam, WorkspaceCommitEditSchema, workspaceCwdDescription, workspaceExcludeGitignoredParam, workspaceExcludeParam, workspaceExcludePresetsParam, workspaceExtensionsParam, WorkspaceInspectEvidenceProtocol, workspaceMaxResultsParam, WorkspacePrepareEditGuidedSchema, WorkspacePrepareEditOperationItemSchema, WorkspacePrepareEditPresetSchema, WorkspacePrepareEditSchema, WorkspaceReadCapability, workspaceRegexParam, WorkspaceSearchExcludePresetIds, WorkspaceToolDescriptionDetail, WorkspaceTransactionAmendCapability, WorkspaceTransactionApplyCapability, WorkspaceTransactionBatchCapability, WorkspaceTransactionCommitCapability, WorkspaceTransactionInspectCapability, WorkspaceTransactionPrepareCapability, WorkspaceTransactionRollbackCapability, WorkspaceTransactionValidateCapability, workspaceTrustParam, wsTool } from './KernelTools'
import { codingToolHelper } from './Tool'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { VelaTool } from './Types'

// ---------------------------------------------------------------------------
// Read / inspect tools
// ---------------------------------------------------------------------------

/** velaros_workspace_status */
const workspaceStatus: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '返回当前工作区内核状态，包括 root、事务数、target 数、活跃文件锁、插件、适配器和校验器。',
    suitable: [
      '需要确认当前活跃工作区、内核是否初始化、插件/校验器/适配器是否加载。',
      '需要排查是否存在活跃文件锁或未清理的事务计数。',
    ],
    forbidden: [
      '不要用它读取文件内容、查看 diff 或修改文件。',
      '不要把返回值当作持续订阅；它只是调用瞬间的状态快照。',
    ],
    usage: ['无参数调用。根据返回的 locks、transactions、plugins 等字段决定下一步排查或编辑动作。'],
    examples: ['检查当前 root 与 locks，确认同一路径是否正被某个 apply/rollback 短暂持锁。'],
    notes: ['返回的是调用瞬间的状态快照。'],
  }),
  schema: z.object({}),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) =>
    runWorkspaceTool(wsTool.status, async () => {
      const kernel = await requireKernel(ctx)
      return kernel.status()
    }),
}

/** 统一的工作区读取工具：单文件读取也走 paths 数组。 */
const workspaceRead: VelaTool<{
  cwd?: string
  paths: string[]
  range?: { startLine?: number; endLine?: number }
  baseRevisions?: Record<string, string>
  maxBytes?: number
  maxChars?: number
  allowUnbounded?: boolean
  trust?: Record<string, unknown>
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '读取工作区内文本快照，并返回 content、path、range 与 snapshot.revision，供后续编辑按版本锚定。',
    suitable: [
      '编辑前需要查看文件正文或取得最新 revision。',
      '收到 BASE_REVISION_MISMATCH、stale:true 占位或怀疑文件已被其他线程改动时，需要重新读取。',
      '需要批量读取少量文件，且这些文件可以共用同一个 range/max 上界。',
    ],
    forbidden: [
      '默认禁止无界读取；必须提供 range.endLine、maxBytes、maxChars，或确认安全后显式传 allowUnbounded:true。',
      `不要用它按文件名/目录名发现路径；改用 ${wsTool.listFiles}。`,
      '不要读取二进制文件或巨大日志的整文件内容；先用 range/max 限制。',
      '不要沿用对话历史里 stale:true 的旧正文准备编辑。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      '传 paths 数组；单文件读取也使用 paths: ["src/app.ts"]。',
      '读取结果统一返回 { rootPath, count, files }，files 内每项包含 content、range 与 snapshot.revision。',
      '大文件优先用 range 限定行号，再用 maxChars/maxBytes 兜底；只有确认安全时才传 allowUnbounded:true。',
    ],
    examples: [
      '读单文件前 120 行：paths=["src/app.ts"], range={ startLine:1, endLine:120 }, maxChars=50000。',
      'revision 不一致后：重新读取同一路径并用返回的新 snapshot.revision 准备下一次编辑。',
    ],
    notes: ['返回 snapshot.revision，后续编辑应使用它锚定版本。'],
  }),
  schema: z
    .strictObject({
      cwd: z.string().optional().describe(workspaceCwdDescription),
      paths: z
        .array(z.string().min(1))
        .min(1)
        .max(20)
        .describe(
          parameterDescription({
            description: '要读取的工作区相对路径列表。',
            usage: ['即使只读取一个文件，也传单元素数组。'],
            notes: ['最多 20 个。'],
          })
        ),
      range: z
        .strictObject({
          startLine: optionalReadStartLine('可选，起始行（从 1 计）'),
          endLine: optionalReadEndLine('可选，结束行（从 1 计）'),
        })
        .optional(),
      baseRevisions: z
        .record(z.string(), z.string())
        .optional()
        .describe(workspaceBaseRevisionsParam),
      maxBytes: z
        .number()
        .int()
        .positive()
        .max(5 * 1024 * 1024)
        .optional()
        .describe(
          parameterDescription({
            description: '按行截取后的 UTF-8 字节上限。',
            notes: ['最大 5 MiB。'],
          })
        ),
      maxChars: optionalReadMaxChars(
        500_000,
        '字符上限；大文件请显式设置，禁止无界读取'
      ),
      allowUnbounded: z.boolean().optional().describe(workspaceAllowUnboundedParam),
      trust: z.record(z.string(), z.unknown()).optional().describe(workspaceTrustParam),
    })
    .superRefine((value, ctx) => {
      const endLine = value.range?.endLine
      if (
        isNumber(value.range?.startLine) &&
        isNumber(endLine) &&
        value.range.startLine > endLine
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['range', 'endLine'],
          message: ToolInputBoundMessages.lineRangeOrder,
        })
      }
      const hasBound = isNumber(endLine) || isNumber(value.maxBytes) || isNumber(value.maxChars)
      if (!hasBound && !value.allowUnbounded) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['allowUnbounded'],
          message: '无界读取必须显式传 allowUnbounded:true',
        })
      }
      for (const path of Object.keys(value.baseRevisions ?? {})) {
        if (!value.paths.includes(path)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['baseRevisions', path],
            message: 'baseRevisions 只能包含 paths 中的路径',
          })
        }
      }
    }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const range = input.range
    try {
      const readOne = async () => {
        const kernel = await requireKernel(ctx)
        return readWorkspacePaths(kernel, ctx.workspace.getRootPath(), {
          paths: input.paths,
          range,
          maxBytes: input.maxBytes,
          maxChars: input.maxChars,
          baseRevisions: input.baseRevisions,
          trust: input.trust,
        })
      }
      return await runWithDirectory(ctx, input.cwd, readOne)
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      return buildToolErrorResult(wsTool.read, error, {
        paths: toOptional(input.paths),
      })
    }
  },
}

/** velaros_workspace_file_stat */
const workspaceFileStat: VelaTool<{
  cwd?: string
  path: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '读取单个工作区路径的轻量元信息，不返回正文：类型、大小、可用行数、revision 与建议的有界读取范围。',
    suitable: [
      `未知文件大小、类型或 revision 时，先用它判断下一步是否需要 ${wsTool.read}。`,
      '需要在 list/search 命中后快速确认目标是否可读、是否二进制或是否适合按行读取。',
    ],
    forbidden: [
      '不要用它获取正文内容；需要文本时继续调用有界 read。',
      `不要用它做正文搜索；需要定位候选片段时用 ${wsTool.search}。`,
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: ['传入相对 path。返回 recommendedRead 时，可把其中的 range 作为后续 read 的起点。'],
    examples: ['先检查 src/app.ts 的 sizeBytes、lineCount、revision，再决定读取哪一段。'],
    notes: ['不返回正文内容。'],
  }),
  schema: z.object({
    cwd: z.string().optional().describe(workspaceCwdDescription),
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要检查的工作区路径。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    try {
      return await runWithDirectory(ctx, input.cwd, async () => {
        const kernel = await requireKernel(ctx)
        return kernel.stat({ path: input.path })
      })
    } catch (error) {
      return buildToolErrorResult(wsTool.stat, error, { path: input.path })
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
  excludePresets?: WorkspaceSearchExcludePreset[]
  exclude?: string[]
  excludeGitignored?: boolean
  path?: string
  confirmRisk?: boolean
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '只搜索文件正文，返回命中路径、行范围、片段和 revision；底层使用 ripgrep 与工作区内核适配器。',
    suitable: [
      '需要查找真实出现在源码、配置或文档里的字符串/正则。',
      '需要确认 replace_text/delete_text 的 oldText 是否唯一。',
      '需要用 glob、extensions 或 path 将内容搜索限制在某个子树。',
    ],
    forbidden: [
      `不要用它按目录名、文件名或路由路径发现文件；改用 ${wsTool.listFiles}。`,
      '不要把 components/pages 这类路径片段当作正文搜索条件，除非文件内容里确实会写出该字面量。',
      '避免在整仓库运行过宽正则；先用 path/glob/extensions/maxResults 收窄。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      'query 是正文里的字面量；regex:true 时按正则解释。',
      '用 path 指定相对子树根，用 glob/extensions/excludePresets/exclude 过滤文件集合，用 maxResults 控制返回量。',
      '默认遵守 .gitignore；如需搜索被忽略文件，明确传 excludeGitignored:false，并同时用 path/glob/extensions 收窄范围。',
      'coverage 通常是测试覆盖率生成物，只有在本轮不需要分析覆盖率报告时才用 test-artifacts/common-source-noise 排除。',
      '只有在关闭默认 .gitignore 且宽范围扫描时，才可能返回 needs_model_confirmation；请缩小范围或补排除项后重试。',
      'caseSensitive 控制大小写；不确定时先用较窄 query 搜，再扩大范围。',
    ],
    examples: [
      '查找某个导入来源：query="from \\"@/lib/api\\"", extensions=["ts","tsx"], maxResults=50。',
      '验证唯一旧文本：query="function normalizePath", path="packages/workspace/src", maxResults=10。',
    ],
    notes: ['搜索对象是文件正文，不是路径名。'],
  }),
  schema: z.object({
    cwd: z.string().optional().describe(workspaceCwdDescription),
    query: z
      .string()
      .min(1)
      .describe(
        parameterDescription({
          description: '文件正文查询条件。',
          notes: ['不是路径过滤器；按路径或文件名发现请使用路径列出能力。'],
        })
      ),
    regex: z.boolean().optional().describe(workspaceRegexParam),
    caseSensitive: z.boolean().optional().describe(workspaceCaseSensitiveParam),
    maxResults: z
      .number()
      .int()
      .positive()
      .max(500)
      .optional()
      .describe(workspaceMaxResultsParam),
    glob: z.string().optional().describe(
      parameterDescription({
        description: '文件 glob 过滤。',
        usage: ['例如 *.ts、**/*.spec.ts。'],
      })
    ),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe(workspaceExtensionsParam),
    excludePresets: z
      .array(z.enum(WorkspaceSearchExcludePresetIds))
      .max(5)
      .optional()
      .describe(workspaceExcludePresetsParam),
    exclude: z
      .array(z.string().min(1))
      .max(50)
      .optional()
      .describe(workspaceExcludeParam),
    excludeGitignored: z
      .boolean()
      .optional()
      .describe(workspaceExcludeGitignoredParam),
    path: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '正文搜索的相对子树根。',
          notes: ['仍然搜索文件内容，不列目录。'],
        })
      ),
    confirmRisk: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否确认执行风险预检拦截的搜索。',
          notes: ['仅当返回 needs_model_confirmation 后仍需执行时传 true。'],
        })
      ),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const preflight = buildDiscoveryPreflight(wsTool.search, input)
    if (preflight) return preflight
    const extGlobs = (input.extensions ?? []).map((ext) => `**/*.${ext.replace(/^\./, '')}`)
    const include = [...(input.glob ? [input.glob] : []), ...extGlobs]
    const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
    return runWorkspaceTool(wsTool.search, () =>
      runWithDirectory(ctx, input.cwd, async () => {
        const kernel = await requireKernel(ctx)
        const result = await kernel.search({
          query: input.query,
          regex: input.regex,
          maxResults: input.maxResults,
          include: optionalWhen((!include.isEmpty), include),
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
      })
    )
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
  include?: string[]
  excludePresets?: WorkspaceSearchExcludePreset[]
  exclude?: string[]
  excludeGitignored?: boolean
  view?: 'flat' | 'tree'
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
  confirmRisk?: boolean
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '在工作区根下列目录，或按路径/文件名/目录名/glob/扩展名发现文件与目录。',
    suitable: [
      '需要找文件、目录、路由路径或某类扩展名文件。',
      '需要列出某个目录的直接子项或有限深度子树。',
      '内容搜索找不到路径形关键词时，需要改按路径发现。',
    ],
    forbidden: [
      `不要用它搜索文件正文；改用 ${wsTool.search}。`,
      '不要递归遍历时省略 limit；使用 query、glob 或 extensions 时必须提供 maxDepth。',
      '不要假设默认深度能到达深层目录；maxDepth 要覆盖目标路径深度。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      '不带 query/glob/extensions 时是列目录模式；path 默认 "."，recursive/maxDepth 控制遍历。',
      '带 query/glob/extensions 时是发现模式；schema 要求提供 maxDepth，可用 entryTypes 限定 file/directory。',
      '默认遵守 .gitignore；如果 path 明确指向某个子目录，则默认允许直接进入该子树。',
      'include 用来收窄候选集合，exclude/excludePresets 用来额外排除。',
      'view:"tree" 会把返回结果组织成目录树；默认 view:"flat" 返回扁平路径列表。',
      '用 pathMatchMode 在 contains、exact、fuzzy 间选择路径匹配策略。',
      '只有在关闭默认 .gitignore 且宽范围扫描时，才可能返回 needs_model_confirmation；请缩小范围或补排除项后重试。',
    ],
    examples: [
      '找 pages 目录：query="pages", entryTypes=["directory"], maxDepth=10, limit=50。',
      '找测试文件：glob="**/*.test.ts", maxDepth=12, limit=100。',
    ],
    notes: ['发现路径和列目录统一使用这一入口。'],
  }),
  schema: z
    .object({
      cwd: z.string().optional().describe(workspaceCwdDescription),
      path: z.string().optional().describe(
        parameterDescription({
          description: '列目录或路径发现的起点目录。',
          usage: ['传相对工作区根目录的路径。'],
          notes: ['默认 "."。'],
        })
      ),
      recursive: z.boolean().optional().describe(
        parameterDescription({
          description: '是否递归遍历子目录。',
        })
      ),
      maxDepth: z
        .number()
        .int()
        .positive()
        .max(12)
        .optional()
        .describe(
          parameterDescription({
            description: '从 path 起算的遍历深度。',
            notes: ['使用 query、glob 或 extensions 时必填，最大 12。'],
          })
        ),
      limit: requiredResultLimit(500, '最多返回多少条'),
      query: z
        .string()
        .optional()
        .describe(
          parameterDescription({
            description: '路径或名称子串过滤。',
            notes: ['发现模式使用，需配合 maxDepth；不搜索文件正文。'],
          })
        ),
      glob: z
        .string()
        .min(1)
        .optional()
        .describe(
          parameterDescription({
            description: '路径发现 glob。',
            usage: ['例如 **/pages/**。'],
            notes: ['与其他过滤条件一并使用时需要 maxDepth。'],
          })
        ),
      extensions: z
        .array(z.string().min(1))
        .max(20)
        .optional()
        .describe(workspaceExtensionsParam),
      include: z
        .array(z.string().min(1))
        .max(50)
        .optional()
        .describe(
          parameterDescription({
            description: '包含路径的 glob 列表。',
            usage: ['例如 src/** 或 **/*.test.ts。'],
          })
        ),
      excludePresets: z
        .array(z.enum(WorkspaceSearchExcludePresetIds))
        .max(5)
        .optional()
        .describe(workspaceExcludePresetsParam),
      exclude: z
        .array(z.string().min(1))
        .max(50)
        .optional()
        .describe(workspaceExcludeParam),
      excludeGitignored: z
        .boolean()
        .optional()
        .describe(workspaceExcludeGitignoredParam),
      view: z
        .enum(['flat', 'tree'])
        .optional()
        .describe(
          parameterDescription({
            description: '返回形态。',
            values: ['flat：返回扁平 entries。', 'tree：返回目录树结构。'],
            notes: ['默认 flat。'],
          })
        ),
      entryTypes: z
        .array(z.enum(['file', 'directory']))
        .max(2)
        .optional()
        .describe(
          parameterDescription({
            description: '路径发现返回的条目类型。',
            values: ['file：只返回文件。', 'directory：只返回目录。'],
            notes: ['省略时返回文件和目录。'],
          })
        ),
      pathMatchMode: z
        .enum(['contains', 'exact', 'fuzzy'])
        .optional()
        .describe(
          parameterDescription({
            description: '路径匹配方式。',
            values: [
              'contains：路径包含 query 即匹配。',
              'exact：路径或名称精确匹配 query。',
              'fuzzy：按模糊匹配候选路径。',
            ],
          })
        ),
      confirmRisk: z
        .boolean()
        .optional()
        .describe(
          parameterDescription({
            description: '是否确认执行风险预检拦截的路径发现。',
            notes: ['仅当返回 needs_model_confirmation 后仍需执行时传 true。'],
          })
        ),
    })
    .superRefine(refineRecursiveTraversalInput)
    .superRefine((value, ctx) => {
      const hasFilters = !!(value.query?.trim() || value.glob?.trim() || value.extensions?.length)
      if (hasFilters && !isNumber(value.maxDepth)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxDepth'],
          message: '使用 query、glob 或 extensions 过滤时必须提供 maxDepth',
        })
      }
    }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const hasFilters = !!(input.query?.trim() || input.glob?.trim() || input.extensions?.length)
    const preflight = buildDiscoveryPreflight(wsTool.listFiles, {
      ...input,
      recursive: input.recursive || hasFilters,
    })
    if (preflight) return preflight
    const exclude = resolveWorkspaceSearchExcludes(input.excludePresets, input.exclude)
    const view = input.view ?? 'flat'

    return runWorkspaceTool(wsTool.listFiles, () =>
      runWithDirectory(ctx, input.cwd, async () => {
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
          const entries = await ctx.workspace.findFiles({
            ...discoveryInput,
            exclude,
            limit: input.limit * 8,
            maxDepth: input.maxDepth ?? 12,
          })
          const mapped = entries.map((entry) => ({ path: entry.path, type: entry.type }))
          // 尊重调用方传入的 limit（旧实现硬编码 20，忽略 limit 且 count 上报的是
          // 过量抓取的 entries.length，与实际返回条数不一致）。count == 返回条数。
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
      })
    )
  },
}

/** velaros_workspace_symbols */
const workspaceSymbols: VelaTool<{ path: string }> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '列出单个文件中由适配器抽取的代码符号，例如函数、类、变量、类型等。',
    suitable: [
      '准备按符号名定位、替换或插入代码，需要先确认 name/kind/container。',
      '需要在多个同名符号中选择正确的容器或类型。',
    ],
    forbidden: [
      `不要用它搜索任意正文或跨文件查找；正文用 ${wsTool.search}，路径用 ${wsTool.listFiles}。`,
      `不要假设所有语言/文件都有适配器符号；无符号时改用 ${wsTool.read}、${wsTool.search} 或 ${wsTool.resolveTarget} 的文本锚点。`,
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      `传入相对工作区根的 path。根据返回的符号信息再调用 ${wsTool.resolveTarget} 或 ${wsTool.prepareEdit} 的符号类 operation。`,
    ],
    examples: [
      '在修改 parseConfig 前，先对 path="src/config.ts" 列符号，确认 parseConfig 的 kind 与 container。',
    ],
    notes: ['符号质量取决于对应语言适配器。'],
  }),
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要抽取符号的文件路径。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runWorkspaceTool(
      wsTool.symbols,
      async () => {
        const kernel = await requireKernel(ctx)
        return kernel.listSymbols(input.path)
      },
      { path: input.path }
    ),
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
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '把符号名、行范围或文本锚点解析成带版本的 targetId，用于后续证据收集和编辑事务。',
    suitable: [
      '需要把用户描述的函数、类、片段或行范围变成稳定可引用目标。',
      '准备做符号级编辑、目标附近插入，或构建 EvidencePack。',
      '已知同文件可能被其他线程同时修改，并且能用符号/文本锚点表达目标时，用它减少裸行号漂移风险。',
    ],
    forbidden: [
      `不要用它发现文件路径或搜索正文全集；先用 ${wsTool.listFiles} 或 ${wsTool.search}。`,
      '不要在文件 revision 已变化后继续沿用旧 targetId；先 read 或重新 resolve。',
      '不要在有明确符号/唯一文本锚点时，为同文件并发场景选择裸行范围作为首选。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      '传 path，并在 target 里提供 symbol、range 或 text；expectedMatches 可要求唯一或指定匹配数。',
      `将返回的 targetId 传给 ${wsTool.buildEvidence} 或 ${wsTool.prepareEdit}.operations[].targetId。`,
      '如果 expectedMatches 失败，先缩小 target 或重新读取上下文。',
    ],
    examples: [
      '按符号定位：target={ symbol:{ name:"runWithLease", kind:"function" } }, expectedMatches=1。',
      '按唯一文本锚点定位：target={ text:"const WorkspaceReadCapability =" }, expectedMatches=1。',
    ],
    notes: ['返回的 targetId 只在文件 revision 未变化时可靠。'],
  }),
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '目标文件路径。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
    target: z
      .object({
        symbol: z
          .object({
            name: z.string().describe(
              parameterDescription({
                description: '符号名。',
              })
            ),
            kind: z.string().optional().describe(
              parameterDescription({
                description: '符号类型。',
                usage: ['例如 function、class、method、interface。'],
              })
            ),
            container: z.string().optional().describe(
              parameterDescription({
                description: '符号所在容器。',
                usage: ['例如类名或命名空间名。'],
              })
            ),
          })
          .optional(),
        range: z
          .object({
            startLine: z.number().int().optional().describe(
              parameterDescription({
                description: '目标起始行。',
                notes: ['从 1 计。'],
              })
            ),
            endLine: z.number().int().optional().describe(
              parameterDescription({
                description: '目标结束行。',
                notes: ['从 1 计。'],
              })
            ),
          })
          .optional(),
        text: z.string().optional().describe(
          parameterDescription({
            description: '唯一文本锚点。',
          })
        ),
      })
      .optional()
      .describe(
        parameterDescription({
          description: '解析目标。',
          usage: ['提供 symbol、range 或 text 之一。'],
        })
      ),
    expectedMatches: z.number().int().optional().describe(
      parameterDescription({
        description: '期望匹配数量。',
        notes: ['用于要求唯一匹配或固定匹配数。'],
      })
    ),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runWorkspaceTool(
      wsTool.resolveTarget,
      async () => {
        const kernel = await requireKernel(ctx)
        return kernel.resolveTarget(input)
      },
      { path: input.path }
    ),
}

/** velaros_workspace_build_evidence */
const workspaceBuildEvidence: VelaTool<{
  cwd?: string
  task?: {
    description?: string
    goal?: string
    userConstraints?: string[]
    successCriteria?: string[]
    riskLevel?: string
  }
  target?: {
    targetId?: string
    path?: string
    baseRevision?: string
    range?: { startLine: number; endLine: number }
  }
  include?: {
    currentWindow?: boolean
    windowLinesBefore?: number
    windowLinesAfter?: number
  }
  editScope?: {
    allowedFiles?: string[]
    forbiddenFiles?: string[]
    maxChangedFiles?: number
    maxChangedLines?: number
    allowFullFileRewrite?: boolean
  }
  metadata?: Record<string, any>
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '在 list/search/read/resolve_target 之后构建紧凑 EvidencePack；用 targetId 或 path+range 搭配 include.currentWindow 捕获目标附近上下文、revision 与 citation。',
    suitable: [
      `准备复杂补丁，需要比单次 ${wsTool.read} 更聚焦且可追溯的目标上下文。`,
      '需要把目标窗口、上下文窗口、revision、citation 打成一个证据包供后续编辑引用。',
      `希望把证据包 id 传入 ${wsTool.prepareEdit}，帮助补丁策略选择正确范围。`,
    ],
    forbidden: [
      `不要把它当作完整文件读取；需要正文细节时仍用 ${wsTool.read}。`,
      '简单一两行、上下文已足够明确的改动不必强制构建证据包。',
      '不要传过宽 editScope 让证据包变成低信号上下文。',
    ],
    protocol: WorkspaceInspectEvidenceProtocol,
    usage: [
      `优先传 ${wsTool.resolveTarget} 返回的 targetId；没有 targetId 时传 path+range。`,
      'include.currentWindow=true 会读取目标前后窗口；windowLinesBefore/windowLinesAfter 控制窗口大小。',
      'editScope.allowedFiles/forbiddenFiles 限定编辑范围，不用于扩大上下文读取。',
      `把返回的 evidenceId 传给 ${wsTool.prepareEdit}.evidenceId。`,
    ],
    examples: [
      '替换函数实现前：target={ targetId }, include={ currentWindow:true, windowLinesBefore:8, windowLinesAfter:12 }。',
    ],
    notes: ['EvidencePack 用于聚焦后续编辑，不替代完整读取。'],
  }),
  schema: z.object({
    cwd: z.string().optional(),
    task: z
      .object({
        description: z.string().optional(),
        goal: z.string().optional(),
        userConstraints: z.array(z.string()).optional(),
        successCriteria: z.array(z.string()).optional(),
        riskLevel: z.string().optional(),
      })
      .optional(),
    target: z
      .object({
        targetId: z.string().optional(),
        path: z.string().optional(),
        baseRevision: z.string().optional(),
        range: z
          .object({
            startLine: z.number().int().positive(),
            endLine: z.number().int().positive(),
          })
          .optional(),
      })
      .optional(),
    include: z
      .object({
        currentWindow: z.boolean().optional(),
        windowLinesBefore: z.number().int().min(0).max(200).optional(),
        windowLinesAfter: z.number().int().min(0).max(200).optional(),
      })
      .optional(),
    editScope: z
      .object({
        allowedFiles: z.array(z.string()).optional(),
        forbiddenFiles: z.array(z.string()).optional(),
        maxChangedFiles: z.number().int().positive().optional(),
        maxChangedLines: z.number().int().positive().optional(),
        allowFullFileRewrite: z.boolean().optional(),
      })
      .optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const { cwd, ...evidenceInput } = input
    return runWorkspaceTool(wsTool.buildEvidence, () =>
      runWithDirectory(ctx, cwd, async () => {
        const kernel = await requireKernel(ctx)
        return kernel.buildEvidencePack(evidenceInput as BuildEvidencePackInput)
      })
    )
  },
}

/** velaros_workspace_prepare_edit */
const workspacePrepareEdit: VelaTool<WorkspacePrepareEditInput> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description: `将一项或多项编辑操作暂存为事务并返回完整 diff；本工具不写盘，真正写入由 ${wsTool.applyEdit} 完成。`,
    suitable: [
      '已经读取到足够上下文和最新 revision，需要生成可审阅的补丁事务。',
      '常规单线程/无已知同文件并发时，选择最贴合语义、最清楚、最容易验证的 operation。',
      '只有当上下文明确知道其他项目线程、session 线程或 team worker 正在/可能同时修改同一文件时，才优先选择排队后更容易安全重放的 operation。',
      '需要先 dryRun:true 查看 diff，或传 evidenceId 提高复杂编辑的定位质量。',
    ],
    forbidden: [
      '不要把“排队友好”当成所有编辑的默认偏好；如果只有自己在改，按任务语义选最合适的工具即可。',
      '已知同文件并发且存在唯一 oldText、anchorText、符号名或 import 语义时，不要优先使用裸行号/range 这类容易漂移的定位。',
      '不要用 append_text/prepend_text 代替有明确结构位置的代码修改；它们只适合自然追加/前置的文本。',
      `不要使用 stale:true 占位或过期正文准备补丁；先 ${wsTool.read} 取得正文和 snapshot.revision。`,
      '不要用 create_file overwrite:true、delete_file 或 rename_file 表达普通文本修改，除非任务明确要求文件级操作。',
    ],
    usage: [
      `operations 每项包含 operation、可选 targetId、constraints、reason；targetId 来自 ${wsTool.resolveTarget}。`,
      'operation.type 可用：replace_text、delete_text、insert_text、insert_text_at_anchor、append_text、prepend_text、replace_symbol、insert_before_symbol、insert_after_symbol、add_import、remove_import、create_file、delete_file、rename_file、json_patch、custom。',
      '排队可重放候选：replace_text(oldText 唯一)、delete_text(oldText 唯一)、符号类 operation、insert_text_at_anchor(anchorText 唯一)、add_import/remove_import、append_text/prepend_text。apply 时若 revision 已变，内核会尝试在最新快照上重放；失败会要求重新读取。',
      '非并发或不适合重放时，可以使用更直接的 targetId/range/json_patch/custom；关键是 diff 要准确、可审阅。',
      'custom 是扩展点，不是内置通用编辑方式；只有当前工作区注册了能处理该 payload 的 adapter/strategy 时才使用。',
      '如果返回 needs_model_confirmation，表示工具尚未生成事务；请缩小编辑范围/更换 operation，或确认必要后带 confirmRisk:true 重试。',
      `baseRevision 应来自最近一次 ${wsTool.read} 的 snapshot.revision；dryRun:true 只看 diff，不暂存事务。`,
    ],
    examples: [
      '普通单线程替换：operation={ type:"replace_text", path:"src/a.ts", oldText:"return false", newText:"return true" }。',
      '已知同文件并发时插入：operation={ type:"insert_text_at_anchor", path:"src/a.ts", anchorText:"export function run()", position:"before", text:"// note\\n", expectedMatches:1 }。',
      '自然追加文档项：operation={ type:"append_text", path:"CHANGELOG.md", text:"\\n- Fix workspace queueing.\\n", skipIfAlreadyPresent:true }。',
    ],
    notes: [
      `如果 ${wsTool.applyEdit} 返回 BASE_REVISION_MISMATCH，重新 ${wsTool.read} 受影响文件并基于新 revision 准备新事务。`,
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles，继续编辑前重新读取这些路径，确保后续上下文与最新磁盘一致。`,
    ],
  }),
  schema: WorkspacePrepareEditSchema,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'workspace-edit',
        description: '准备一个简单 replace_text 编辑事务。',
        suitable: ['只需要把文件中的唯一旧文本替换为新文本。'],
        forbidden: ['不要用于符号、import、JSON 或多操作编辑。'],
        usage: ['传 path、oldText、newText；可传 baseRevision。'],
        examples: ['preset({ path: "src/a.ts", oldText: "return false", newText: "return true" })。'],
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
        examples: ['guided({ edits: [{ type: "append_text", path: "CHANGELOG.md", text: "\\n- Fix.\\n" }] })。'],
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
        examples: ['expert({ operations: [{ operation: { type: "add_import", path: "src/a.ts", module: "./b", named: ["B"] } }] })。'],
        notes: ['完整能力仍只暂存事务，不写盘。'],
      }),
      schema: WorkspacePrepareEditSchema,
    },
  },
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionPrepareCapability,
  isConcurrencySafe: () => false,
  execute: async ({ cwd, confirmRisk, ...input }, ctx) => {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'prepare edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const preflight = buildEditPreflight(wsTool.prepareEdit, {
      ...input,
      confirmRisk,
    })
    if (preflight) return preflight

    return runWithDirectory(ctx, cwd, async () => {
      try {
        const kernel = await requireKernel(ctx)
        return await kernel.prepareEdit(input)
      } catch (error) {
        augmentRevisionMismatchMessage(error)
        augmentPrepareEditSnapshotHints(error)
        return buildToolErrorResult(wsTool.prepareEdit, error)
      }
    })
  },
}

/** velaros_workspace_amend_edit */
const workspaceAmendEdit: VelaTool<WorkspaceAmendEditInput> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      '在已有准备事务上追加一个或多个局部修补操作；修补会基于该事务的 overlay 内容生成并合并回同一个 transactionId。',
    suitable: [
      `${wsTool.commitEdit}/${wsTool.validate}/${wsTool.diff} 后模型审核发现少量问题，需要只改某个点或几个点。`,
      '校验发现可定位的小问题，想保留原事务的其他改动并重新校验。',
      '需要在 apply 前合并格式、导入、命名或小范围逻辑修正。',
    ],
    forbidden: [
      '不要用它创建独立新事务；它只能修补已有 transactionId。',
      '如果原事务范围明显错误、目标文件错误或 diff 大面积偏离，应重新准备事务而不是 amend。',
      `如果事务已 apply，请用新的 ${wsTool.commitEdit}/${wsTool.prepareEdit}，不要 amend 已应用事务。`,
    ],
    usage: [
      `传 transactionId 和 operations；operations 形状与 ${wsTool.prepareEdit} 相同，可一次追加一个或多个修补操作。`,
      '修补基于 staged overlay 计算，所以 oldText/anchor 应写事务预览后的内容，而不是磁盘旧内容。',
      `amend 后重新 ${wsTool.validate} 或继续 ${wsTool.commitEdit} 的 apply/review 流程。`,
    ],
    examples: [
      '修一个点：transactionId="tx_abc", operations=[{ operation:{ type:"replace_text", path:"src/a.ts", oldText:"bad", newText:"good" }}]。',
      '补多个点：同一次 operations 放多个 replace_text/insert_text_at_anchor/add_import。',
    ],
    notes: ['返回同一个 transactionId 的更新后 diff。'],
  }),
  schema: WorkspaceAmendEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionAmendCapability,
  isConcurrencySafe: () => false,
  execute: async ({ confirmRisk, ...input }, ctx) => {
    const preflight = buildEditPreflight(wsTool.amendEdit, {
      operations: input.operations,
      confirmRisk,
    })
    if (preflight) return preflight

    try {
      const kernel = await requireKernel(ctx)
      return await kernel.amendEdit(input)
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      augmentPrepareEditSnapshotHints(error)
      return buildToolErrorResult(wsTool.amendEdit, error, {
        transactionId: input.transactionId,
      })
    }
  },
}

const workspaceApplyEdit: VelaTool<{ transactionId: string; confirmRisk?: boolean }> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description: '提交已暂存的编辑事务；内核获取文件锁、检查 revision，并将补丁写入磁盘。',
    suitable: [
      `${wsTool.prepareEdit} 已生成事务，diff 已审阅或风险可接受，准备真正写盘。`,
      `${wsTool.validate}/${wsTool.diff} 通过后需要完成事务。`,
      '多个线程提交同一文件时，可以让 apply 进入内核队列，由文件锁串行写入。',
    ],
    forbidden: [
      '不要直接用它创建或修改文件；它只能提交已有 transactionId。',
      'diff 未审阅、事务目标不明确或工作区尚未授权时不要 apply；risk 字段只用于模型自我审查和外部监督分析。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期事务；先重新 ${wsTool.read} 并准备事务。`,
    ],
    usage: [
      `传 ${wsTool.prepareEdit} 返回的 transactionId。`,
      '如果返回 needs_model_confirmation，表示工具尚未写盘；请先审阅 diff/validate，或确认必要后带 confirmRisk:true 重试。',
      '同一路径 apply 会排队持锁；如果等待期间文件 revision 变化，内核会对可重放 operation 尝试重放，否则报 BASE_REVISION_MISMATCH。',
      '读取返回的 changedFiles、oldRevisions、newRevisions；若有 rebasedFiles，继续编辑前重新读取这些文件。',
    ],
    examples: [
      '提交事务：transactionId="tx_abc123"。',
      '并发场景：两个 team worker apply 同一路径时，后到者等待锁；若补丁可安全重放则写入，否则提示重新读取。',
    ],
    notes: ['真正写盘发生在本工具。'],
  }),
  schema: z.object({
    transactionId: z.string().min(1).describe(
      parameterDescription({
        description: '要应用的编辑事务 ID。',
        notes: [`来自 ${wsTool.prepareEdit}。`],
      })
    ),
    confirmRisk: z
      .boolean()
      .optional()
      .describe(
        parameterDescription({
          description: '是否确认提交风险预检拦截的事务。',
          notes: ['仅当返回 needs_model_confirmation 后仍需提交时传 true。'],
        })
      ),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionApplyCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    if (!input.confirmRisk) {
      const transactionLookup = (kernel as { getTransaction?: (transactionId: string) => unknown }).getTransaction
      const tx =
        transactionLookup
          ? transactionLookup(input.transactionId)
          : null
      const advisories = transactionPreflightAdvisories(tx)
      if (!advisories.isEmpty) return buildModelPreflightResult(wsTool.applyEdit, advisories)
    }
    try {
      return await withApprovalContext(
        {
          execution: ctx.execution!,
          abortSignal: ctx.abortSignal,
        },
        () => kernel.applyEdit({ transactionId: input.transactionId })
      )
    } catch (error) {
      augmentRevisionMismatchMessage(error)
      return buildToolErrorResult(wsTool.applyEdit, error, {
        transactionId: input.transactionId,
      })
    }
  },
}

/** velaros_workspace_commit_edit */
const workspaceCommitEdit: VelaTool<WorkspaceCommitEditInput> = {
  description: toolDescription({
    categoryId: 'workspace-edit',
    description:
      '一步完成编辑事务：生成暂存补丁、用暂存后的内容运行注册校验器，校验通过后默认自动写入磁盘。',
    suitable: [
      '已经读取足够上下文并准备直接完成一次低风险或中等范围的代码/文本修改。',
      '希望工具自动挡住括号不匹配、JSON 无效、插件语法错误、后置条件失败等可由注册校验器发现的问题。',
      '需要减少 prepare/validate/apply 三段式往返，同时仍保留事务 ID 和版本锁语义。',
    ],
    forbidden: [
      `用户明确要求先人工审阅 diff 时，仍使用 ${wsTool.prepareEdit} → ${wsTool.diff}/${wsTool.validate} → ${wsTool.applyEdit}。`,
      '不要期待 workspace 核心内置某门语言的完整语义检查；语言/类型/格式能力来自外部注册的 adapter/validator 插件。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期参数；先重新 ${wsTool.read} 并基于最新 revision 重建编辑。`,
    ],
    usage: [
      `${wsTool.commitEdit} 的 operations 与 ${wsTool.prepareEdit} 相同；路径仍必须写在 operation.path 内或通过 targetId 定位。`,
      '默认 autoApply:true：只有校验通过且事务低风险、单文件、小变更时才自动 apply；其他情况返回 needs_model_review，不写盘。',
      '默认 autoFix:true：仅对本轮运行的校验器尝试自动修复，并基于 overlay 合入同一事务后重新 validate。',
      'Prettier/ESLint 属于最终整理检查，默认不在 commit_edit 里运行或修复；只有显式传入 checks:["external.prettier"]、checks:["external.eslint"] 时才运行。',
      'autoApply:false 可只生成并校验事务；返回 transactionId 后可继续 diff 或手动 apply。',
      'split:auto 会按文件/target/operation 自动拆成子事务；任一子事务需要审核时，本轮不会写盘。',
      'checks/postconditions 只表达要运行的校验；实际能力由当前工作区注册插件决定。',
      `如果返回 needs_model_review，模型应审阅 diagnostics/diff；局部问题用 ${wsTool.amendEdit} 给对应 transactionId 追加一个或多个修补 operation。`,
    ],
    examples: [
      '一步替换并校验：operations=[{ operation:{ type:"replace_text", path:"src/a.ts", oldText:"return false", newText:"return true" }}]。',
      '带后置条件：postconditions=[{ type:"must_contain", value:"export function" }]。',
    ],
    notes: ['autoApply 默认开启，但高风险或需审核事务不会自动写盘。'],
  }),
  schema: WorkspaceCommitEditSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionCommitCapability,
  isConcurrencySafe: () => false,
  execute: async (
    { cwd, confirmRisk, autoApply, autoFix, split, checks, postconditions, ...prepareInput },
    ctx
  ) => {
    const shouldAutoApply = autoApply ?? true
    const shouldAutoFix = autoFix ?? true
    const splitMode = split ?? 'auto'
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd,
      operation: 'commit edit transaction',
    })
    if (denied) return buildWorkspaceMutationSkippedResult(denied)

    const preflight = buildEditPreflight(wsTool.commitEdit, {
      ...prepareInput,
      confirmRisk,
    })
    if (preflight) return preflightToModelReview(preflight)

    return runWithDirectory(ctx, cwd, async () => {
      const kernel = await requireKernel(ctx)
      const { checks: validationChecks, deferredFinalizerChecks } =
        await resolveCommitValidationChecks(kernel, checks)
      const pendingGroups = splitCommitOperations(prepareInput.operations, splitMode)
      const preparedGroups: CommitEditPreparedGroup[] = []

      for (let index = 0; index < pendingGroups.length; index += 1) {
        const group = pendingGroups[index]
        let tx: PreparedTransaction
        try {
          tx = await kernel.prepareEdit({
            ...prepareInput,
            operations: group.operations,
          })
        } catch (error) {
          if (
            splitMode === 'auto' &&
            group.operations.length > 1 &&
            error instanceof WorkspaceError &&
            error.reason === 'SCOPE_VIOLATION'
          ) {
            pendingGroups.splice(
              index,
              1,
              ...group.operations.map((operation, operationIndex) => ({
                groupId: `${group.groupId}:operation:${operationIndex}`,
                operations: [operation],
              }))
            )
            index -= 1
            continue
          }
          if (error instanceof WorkspaceError && error.reason === 'SCOPE_VIOLATION') {
            return buildModelReviewResult(wsTool.commitEdit, [error.message], {
              failedGroupId: group.groupId,
              error: { reason: error.reason, message: error.message, details: error.details },
            })
          }
          augmentRevisionMismatchMessage(error)
          augmentPrepareEditSnapshotHints(error)
          return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
            failedGroupId: group.groupId,
            error: toErrorObject(error),
            diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.prepare`, error)],
          })
        }

        let validation: ValidationResult
        let fix: FixResult | undefined
        try {
          validation = await attachSystemToolSuggestion(
            await kernel.validate({
              transactionId: tx.transactionId,
              checks: validationChecks,
              postconditions,
            }),
            ctx
          )
          if (!validation.ok && shouldAutoFix) {
            fix = await attachSystemToolSuggestion(
              await kernel.fixTransaction({
                transactionId: tx.transactionId,
                checks: validationChecks,
                maxPasses: 2,
              }),
              ctx
            )
            if (fix.changed) {
              validation = await attachSystemToolSuggestion(
                await kernel.validate({
                  transactionId: tx.transactionId,
                  checks: validationChecks,
                  postconditions,
                }),
                ctx
              )
            }
          }
        } catch (error) {
          augmentRevisionMismatchMessage(error)
          return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
            failedGroupId: group.groupId,
            transactionId: tx.transactionId,
            prepared: summarizePreparedTransaction(tx),
            error: toErrorObject(error),
            diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.validate`, error)],
          })
        }
        preparedGroups.push({
          groupId: group.groupId,
          operations: group.operations,
          tx,
          validation,
          fix,
        })
      }

      const transactionSummaries = preparedGroups.map(summarizeCommitGroup)
      const changedFiles = uniqueValues(preparedGroups.flatMap((group) => group.tx.changedFiles))
      const changedLines = preparedGroups.reduce((sum, group) => sum + group.tx.changedLines, 0)
      const risk = preparedGroups.some((group) => group.tx.risk === 'high')
        ? 'high'
        : preparedGroups.some((group) => group.tx.risk === 'medium')
          ? 'medium'
          : 'low'
      const baseResult = {
        transactionId:
          optionalWhen((preparedGroups.length === 1), preparedGroups[0]?.tx.transactionId),
        transactionIds: preparedGroups.map((group) => group.tx.transactionId),
        changedFiles,
        changedLines,
        risk,
        transactions: transactionSummaries,
        prepared: optionalWhen((preparedGroups.length === 1), transactionSummaries[0]?.prepared),
        validation: optionalWhen((preparedGroups.length === 1), transactionSummaries[0]?.validation),
        ...(deferredFinalizerChecks.length > 0
          ? {
              deferredFinalizerChecks,
              finalizerNote:
                'commit_edit 默认跳过 Prettier/ESLint；这些检查应在最终整理阶段运行，或显式通过 checks 请求。',
            }
          : {}),
      }

      const failedGroups = preparedGroups.filter((group) => !group.validation.ok)
      if (!failedGroups.isEmpty) {
        return buildModelReviewResult(
          wsTool.commitEdit,
          failedGroups.map((group) => `子事务 ${group.tx.transactionId} 校验失败`),
          {
            ...baseResult,
            failedTransactions: failedGroups.map(summarizeCommitGroup),
          }
        )
      }

      if (!shouldAutoApply) {
        return {
          ...baseResult,
          status: 'validated' as const,
          changed: false,
          applied: false,
        }
      }

      const reviewReasons = preparedGroups.flatMap((group) => [
        ...transactionRequiresModelReview(group.tx, group.operations),
        ...transactionPreflightAdvisories(group.tx).map((advisory) => advisory.message),
      ])
      if (!reviewReasons.isEmpty && !confirmRisk) {
        return buildModelReviewResult(wsTool.commitEdit, uniqueValues(reviewReasons), baseResult)
      }

      const applyResults: ApplyResult[] = []
      try {
        for (const group of preparedGroups) {
          const applyResult = await withApprovalContext(
            {
              execution: ctx.execution!,
              abortSignal: ctx.abortSignal,
            },
            () => kernel.applyEdit({ transactionId: group.tx.transactionId })
          )
          applyResults.push(applyResult)
        }

        if (applyResults.length === 1 && preparedGroups[0]) {
          const [applyResult] = applyResults
          return {
            ...baseResult,
            ...flattenApplyResult(applyResult),
            status: 'applied' as const,
            changed: true,
            applied: true,
            apply: applyResult,
          }
        }

        return {
          ...baseResult,
          oldRevisions: Object.assign({}, ...applyResults.map((result) => result.oldRevisions)),
          newRevisions: Object.assign({}, ...applyResults.map((result) => result.newRevisions)),
          status: 'applied' as const,
          changed: true,
          applied: true,
          applyResults,
        }
      } catch (error) {
        const rolledBackTransactions: string[] = []
        for (const applied of [...applyResults].reverse()) {
          try {
            await kernel.rollback({ transactionId: applied.transactionId })
            rolledBackTransactions.push(applied.transactionId)
          } catch (rollbackError) {
            Log.tag('WorkspaceKernelTools').warn('回滚已应用子事务失败', {
              transactionId: applied.transactionId,
              error: rollbackError,
            })
          }
        }
        if (!rolledBackTransactions.isEmpty && error instanceof Error) {
          error.message = `${error.message} 已尝试回滚已应用子事务：${rolledBackTransactions.join(', ')}。`
        }
        return buildModelReviewResult(wsTool.commitEdit, [modelVisibleErrorMessage(error)], {
          ...baseResult,
          error: toErrorObject(error),
          diagnostics: [modelVisibleErrorDiagnostic(`${wsTool.commitEdit}.apply`, error)],
          rolledBackTransactions,
          appliedTransactionsBeforeFailure: applyResults.map((result) => result.transactionId),
        })
      }
    })
  },
}

/** velaros_workspace_validate */
const workspaceValidate: VelaTool<{
  transactionId?: string
  paths?: string[]
  checks?: string[]
  postconditions?: Array<{ type: string; value: any }>
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '对已暂存事务或一组路径运行工作区注册的校验器，返回诊断和检查结果。',
    suitable: [
      `${wsTool.prepareEdit} 后、${wsTool.applyEdit} 前，需要确认语法、格式、类型或自定义检查是否通过。`,
      '修改后需要对一组路径做只读验证。',
      '需要用 postconditions 表达额外后置条件。',
    ],
    forbidden: [
      `不要把它当成读取文件内容或查看 diff 的工具；分别用 ${wsTool.read} 或 ${wsTool.diff}。`,
      '不要认为 validate 通过就等于业务逻辑完全正确；它只覆盖已注册校验器。',
      '不要用它修改文件；本工具只读。',
    ],
    usage: [
      '传 transactionId 校验某个暂存事务，或传 paths 校验指定相对路径。',
      'postconditions 可附加结构化条件；返回 ok、diagnostics、checks。',
      '如果返回错误诊断，重新读取相关上下文并准备修复事务。',
    ],
    examples: [
      '提交前校验事务：transactionId="tx_abc123"。',
      '校验两个文件：paths=["src/a.ts","src/b.ts"]。',
    ],
    notes: ['只运行已注册校验器。'],
  }),
  schema: z.object({
    transactionId: z.string().optional().describe(
      parameterDescription({
        description: '要校验的暂存事务 ID。',
      })
    ),
    paths: z.array(z.string()).optional().describe(
      parameterDescription({
        description: '要校验的相对路径列表。',
      })
    ),
    checks: z.array(z.string().min(1)).optional().describe(
      parameterDescription({
        description: '要运行的注册校验器名称。',
      })
    ),
    postconditions: z
      .array(z.object({ type: z.string(), value: z.unknown() }))
      .optional()
      .describe(
        parameterDescription({
          description: '额外后置条件检查。',
        })
      ),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionValidateCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    try {
      const result = await kernel.validate(input as ValidateInput)
      return attachSystemToolSuggestion(result, ctx)
    } catch (error) {
      return buildToolErrorResult(wsTool.validate, error, {
        transactionId: toOptional(input.transactionId),
        paths: toOptional(input.paths),
      })
    }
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
  description: toolDescription({
    categoryId: 'workspace-edit',
    description: '回滚一项已应用的事务，按事务补丁历史恢复受影响文件。',
    suitable: ['刚 apply 的事务需要撤销。', '验证或用户反馈确认某个已应用事务不应保留。'],
    forbidden: [
      '不要用它撤销非内核事务产生的手工改动或 git 改动。',
      '不要对未应用、未知或已经回滚的 transactionId 调用。',
      `如果同一路径在该事务后又有重要新改动，先用 ${wsTool.read} 或 ${wsTool.diff} 确认；回滚会写回事务记录中的旧内容。`,
    ],
    usage: [
      '传已成功 apply 的 transactionId。',
      '内核会对受影响路径加锁，回滚成功后返回 changedFiles。',
      `回滚后如需继续编辑，重新 ${wsTool.read} 相关文件取得最新 revision。`,
    ],
    examples: ['撤销刚应用的事务：transactionId="tx_abc123"。'],
    notes: ['只能回滚 status=applied 的内核事务。'],
  }),
  schema: z.object({
    transactionId: z.string().min(1).describe(
      parameterDescription({
        description: '要回滚的已应用事务 ID。',
      })
    ),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionRollbackCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) =>
    runWorkspaceTool(
      wsTool.rollback,
      async () => {
        const kernel = await requireKernel(ctx)
        return kernel.rollback(input)
      },
      { transactionId: input.transactionId }
    ),
}

/** velaros_workspace_diff */
const workspaceDiff: VelaTool<{ transactionId?: string; sessionTransactionIds?: string[] }> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '返回指定事务或会话事务集合的统一 diff、变更文件和变更行数。',
    suitable: [
      `${wsTool.applyEdit} 前需要审阅 ${wsTool.prepareEdit} 生成的补丁。`,
      `${wsTool.applyEdit} 后需要核对某个事务的改动范围。`,
      'orchestrator/team 会话中需要只查看本会话登记过的事务集合。',
    ],
    forbidden: [
      `不要用它读取文件当前完整内容；用 ${wsTool.read}。`,
      'Orchestrator 模式下不要省略 transactionId 或 sessionTransactionIds，避免读取全局事务 diff。',
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles 且需要继续编辑，不要只看旧 diff；重新 ${wsTool.read} 实际文件。`,
    ],
    usage: [
      '传 transactionId 查看单个事务。',
      '传 sessionTransactionIds 合并查看当前会话内多个事务。',
      '返回 diff 可用于人工审阅、风险判断或生成验证摘要。',
    ],
    examples: [
      '查看单个事务 diff：transactionId="tx_abc123"。',
      '查看会话内多个事务：sessionTransactionIds=["tx_a","tx_b"]。',
    ],
    notes: ['返回 diff、变更文件和变更行数。'],
  }),
  schema: z.object({
    transactionId: z.string().optional().describe(
      parameterDescription({
        description: '要查看的事务 ID。',
      })
    ),
    sessionTransactionIds: z
      .array(z.string().min(1))
      .optional()
      .describe(
        parameterDescription({
          description: '当前 orchestrator 会话事务 ID 集合。',
          notes: ['只合并查看这些事务的 diff。'],
        })
      ),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionInspectCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) =>
    runWorkspaceTool(
      wsTool.diff,
      async () => {
        const kernel = await requireKernel(ctx)
        if (input.sessionTransactionIds && !input.sessionTransactionIds.isEmpty) {
          const results = await Promise.all(
            input.sessionTransactionIds.map((transactionId) => kernel.diff({ transactionId }))
          )
          return combineWorkspaceDiffResults(results)
        }
        return kernel.diff({ transactionId: input.transactionId })
      },
      { transactionId: toOptional(input.transactionId) }
    ),
}

/**
 * velaros_workspace_run_batch
 *
 * 把多个 kernel 操作组织成 DAG 并按依赖顺序运行。这里同样依赖 batch 中包含的
 * prepare/apply 任务在自身路径上完成审批；外层不再统一弹一次工作区授权，
 * 由 kernel 在每个写任务前根据 withApprovalContext 注入的执行环境处理。
 */
const WorkspaceBatchRangeSchema = z.strictObject({
  startLine: optionalReadStartLine('可选，起始行（从 1 计）'),
  endLine: optionalReadEndLine('可选，结束行（从 1 计）'),
})

const WorkspaceBatchReadInputSchema = z
  .strictObject({
    paths: z.array(z.string().min(1)).min(1).max(20).describe(
      parameterDescription({
        description: '要读取的工作区相对路径列表。',
        usage: ['单文件读取也传单元素数组。'],
      })
    ),
    range: WorkspaceBatchRangeSchema.optional().describe(
      parameterDescription({
        description: '有界读取窗口。',
      })
    ),
    baseRevisions: z.record(z.string(), z.string()).optional().describe(workspaceBaseRevisionsParam),
    maxBytes: z.number().int().positive().max(5 * 1024 * 1024).optional().describe(
      parameterDescription({
        description: '读取结果允许返回的最大字节数。',
      })
    ),
    maxChars: optionalReadMaxChars(500_000, '读取结果允许返回的最大字符数'),
    allowUnbounded: z.boolean().optional().describe(workspaceAllowUnboundedParam),
  })
  .superRefine((value, ctx) => {
    const endLine = value.range?.endLine
    if (
      isNumber(value.range?.startLine) &&
      isNumber(endLine) &&
      value.range.startLine > endLine
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['range', 'endLine'],
        message: ToolInputBoundMessages.lineRangeOrder,
      })
    }
    if (
      !isNumber(endLine) &&
      !isNumber(value.maxBytes) &&
      !isNumber(value.maxChars) &&
      !value.allowUnbounded
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allowUnbounded'],
        message: '无界读取必须显式传 allowUnbounded:true',
      })
    }
    for (const path of Object.keys(value.baseRevisions ?? {})) {
      if (!value.paths.includes(path)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baseRevisions', path],
          message: 'baseRevisions 只能包含 paths 中的路径',
        })
      }
    }
  })

const WorkspaceBatchSearchInputSchema = z.strictObject({
  query: z.string().min(1).describe(
    parameterDescription({
      description: '要搜索的文件正文字符串或正则表达式。',
    })
  ),
  regex: z.boolean().optional().describe(workspaceRegexParam),
  root: z.string().optional().describe(
    parameterDescription({
      description: '搜索的相对子树根。',
    })
  ),
  include: z.array(z.string().min(1)).optional().describe(
    parameterDescription({
      description: '包含路径的 glob 列表。',
    })
  ),
  exclude: z.array(z.string().min(1)).optional().describe(
    parameterDescription({
      description: '排除路径的 glob 列表。',
    })
  ),
  excludeGitignored: z.boolean().optional().describe(workspaceExcludeGitignoredParam),
  caseSensitive: z.boolean().optional().describe(workspaceCaseSensitiveParam),
  maxResults: z.number().int().positive().max(500).optional().describe(workspaceMaxResultsParam),
})

const WorkspaceBatchResolveInputSchema = z.strictObject({
  path: z.string().min(1).describe(
    parameterDescription({
      description: '目标所在工作区相对路径。',
    })
  ),
  target: z.record(z.string(), z.unknown()).describe(
    parameterDescription({
      description: '目标选择器，例如 symbol、exactSnippet 或 range。',
    })
  ),
  expectedMatches: z.number().int().positive().optional().describe(
    parameterDescription({
      description: '期望匹配数量。',
    })
  ),
  baseRevision: z.string().optional().describe(
    parameterDescription({
      description: '调用方期望的文件 revision。',
    })
  ),
})

const WorkspaceBatchPrepareInputSchema = z.strictObject({
  operations: z.array(WorkspacePrepareEditOperationItemSchema).min(1).describe(
    parameterDescription({
      description: '要准备的编辑操作列表。',
    })
  ),
  evidenceId: z.string().optional().describe(
    parameterDescription({
      description: '证据包 id。',
    })
  ),
  baseRevision: z.string().optional().describe(
    parameterDescription({
      description: '期望的文件 revision。',
    })
  ),
})

const WorkspaceBatchApplyInputSchema = z.strictObject({
  transactionId: z.string().min(1).describe(
    parameterDescription({
      description: '已准备事务的 id。',
    })
  ),
})

const WorkspaceBatchValidateInputSchema = z.strictObject({
  transactionId: z.string().optional().describe(
    parameterDescription({
      description: '要校验的事务 id。',
    })
  ),
  paths: z.array(z.string().min(1)).optional().describe(
    parameterDescription({
      description: '要校验的工作区相对路径列表。',
    })
  ),
  checks: z.array(z.string().min(1)).optional().describe(
    parameterDescription({
      description: '要运行的 workspace 校验器 id 列表。',
    })
  ),
  postconditions: z.array(z.object({ type: z.string(), value: z.unknown() })).optional().describe(
    parameterDescription({
      description: '要验证的后置条件列表。',
    })
  ),
})

const WorkspaceBatchRollbackInputSchema = z.strictObject({
  transactionId: z.string().min(1).describe(
    parameterDescription({
      description: '已应用事务的 id。',
    })
  ),
})

const WorkspaceBatchReadOperationSchema = z.strictObject({
  kind: z.literal('read').describe(
    parameterDescription({
      description: '读取工作区文件内容。',
    })
  ),
  input: WorkspaceBatchReadInputSchema.describe(
    parameterDescription({
      description: 'read 操作参数；传 paths，并提供 range.endLine、maxBytes、maxChars 或显式 allowUnbounded:true。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'read 批处理操作结构。',
  })
)

const WorkspaceBatchSearchOperationSchema = z.strictObject({
  kind: z.literal('search').describe(
    parameterDescription({
      description: '搜索工作区文件正文。',
    })
  ),
  input: WorkspaceBatchSearchInputSchema.describe(
    parameterDescription({
      description: 'search 操作参数；传 query，可按需指定 regex、root、include、exclude 与 maxResults。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'search 批处理操作结构。',
  })
)

const WorkspaceBatchResolveOperationSchema = z.strictObject({
  kind: z.literal('resolve').describe(
    parameterDescription({
      description: '解析可复用的编辑目标。',
    })
  ),
  input: WorkspaceBatchResolveInputSchema.describe(
    parameterDescription({
      description: 'resolve 操作参数；传 path、target，并可提供 expectedMatches 或 baseRevision。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'resolve 批处理操作结构。',
  })
)

const WorkspaceBatchPrepareOperationSchema = z.strictObject({
  kind: z.literal('prepare').describe(
    parameterDescription({
      description: '准备编辑事务但不写盘。',
    })
  ),
  input: WorkspaceBatchPrepareInputSchema.describe(
    parameterDescription({
      description: 'prepare 操作参数；传 operations，可附带 evidenceId 或 baseRevision。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'prepare 批处理操作结构。',
  })
)

const WorkspaceBatchApplyOperationSchema = z.strictObject({
  kind: z.literal('apply').describe(
    parameterDescription({
      description: '应用已准备的编辑事务。',
    })
  ),
  input: WorkspaceBatchApplyInputSchema.describe(
    parameterDescription({
      description: 'apply 操作参数；传 transactionId。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'apply 批处理操作结构。',
  })
)

const WorkspaceBatchValidateOperationSchema = z.strictObject({
  kind: z.literal('validate').describe(
    parameterDescription({
      description: '运行工作区校验。',
    })
  ),
  input: WorkspaceBatchValidateInputSchema.describe(
    parameterDescription({
      description: 'validate 操作参数；传 transactionId、paths、checks 或 postconditions。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'validate 批处理操作结构。',
  })
)

const WorkspaceBatchRollbackOperationSchema = z.strictObject({
  kind: z.literal('rollback').describe(
    parameterDescription({
      description: '回滚已应用事务。',
    })
  ),
  input: WorkspaceBatchRollbackInputSchema.describe(
    parameterDescription({
      description: 'rollback 操作参数；传 transactionId。',
    })
  ),
}).describe(
  parameterDescription({
    description: 'rollback 批处理操作结构。',
  })
)

const WorkspaceBatchOperationSchema = z.discriminatedUnion('kind', [
  WorkspaceBatchReadOperationSchema,
  WorkspaceBatchSearchOperationSchema,
  WorkspaceBatchResolveOperationSchema,
  WorkspaceBatchPrepareOperationSchema,
  WorkspaceBatchApplyOperationSchema,
  WorkspaceBatchValidateOperationSchema,
  WorkspaceBatchRollbackOperationSchema,
]).describe(
  parameterDescription({
    description: '批处理任务操作结构；按 kind 选择对应 input 参数结构。',
  })
)

const WorkspaceRunBatchSchema = z.strictObject({
  tasks: z
    .array(
      z.strictObject({
        id: z.string().describe(
          parameterDescription({
            description: '本批次内唯一任务 ID。',
          })
        ),
        op: WorkspaceBatchOperationSchema,
        dependsOn: z.array(z.string()).optional().describe(
          parameterDescription({
            description: '须先完成的任务 ID 列表。',
          })
        ),
      })
    )
    .min(1)
    .describe(
      parameterDescription({
        description: '批处理任务列表。',
        usage: ['每个任务传 id 与 op；op.kind 决定 op.input 的结构。'],
      })
    ),
  concurrency: z.number().int().positive().optional().describe(
    parameterDescription({
      description: '最大并发任务数。',
      notes: ['默认 4。'],
    })
  ),
  stopOnError: z.boolean().optional().describe(
    parameterDescription({
      description: '任务失败后是否停止后续任务。',
      notes: ['默认 true。'],
    })
  ),
  atomic: z.boolean().optional().describe(
    parameterDescription({
      description: '失败时是否整批回滚已应用部分。',
    })
  ),
  mode: z
    .enum(['dag', 'prepare-then-apply'])
    .optional()
    .describe(
      parameterDescription({
        description: '批处理模式。',
        values: [
          'dag：直接按依赖执行任务图。',
          'prepare-then-apply：先准备并检查冲突，再应用事务。',
        ],
      })
    ),
  conflictCheck: z.boolean().optional().describe(
    parameterDescription({
      description: '是否检查准备事务冲突。',
      notes: ['仅 prepare-then-apply 模式相关。'],
    })
  ),
})

const workspaceRunBatch: VelaTool<z.infer<typeof WorkspaceRunBatchSchema>> = {
  description: toolDescription({
    categoryId: 'workspace-execute',
    description:
      '按依赖关系 DAG 批量执行内核任务，并用 concurrency 控制并发度；可选 atomic 回滚本轮已应用写入。',
    suitable: [
      '多文件重构中有清晰依赖链，想把 read/search/resolve/prepare/apply/validate 编排成批处理。',
      '多个只读任务可以并发，写任务依赖关系明确。',
      '需要 atomic:true 在批次失败时尽量回滚本轮已经应用的事务。',
    ],
    forbidden: [
      '简单单文件编辑不要使用 batch；直接 read/prepare/diff/validate/apply 更清楚。',
      '需要逐步让用户审阅每个 diff 或处理交互式决策时不要把全部步骤塞进 batch。',
      '不要用 batch 逃避同文件并发设计；已知同文件并发时仍要在 prepare 里选合适的可重放 operation，并用 dependsOn 表达真实依赖。',
    ],
    usage: [
      'tasks 每项包含 id、op、可选 dependsOn；op.kind 可为 read、search、resolve、prepare、apply、validate、rollback。',
      '用 dependsOn 串起 prepare -> validate/diff -> apply 等顺序；相互独立的只读任务可并发。',
      'concurrency 限制同时运行任务数；atomic:true 时失败会尝试回滚本批已应用事务。',
    ],
    examples: [
      '并行读取两个文件后分别准备补丁：readA/readB 无依赖，prepareA 依赖 readA，prepareB 依赖 readB。',
      '同一事务链：prepare1 -> validate1 -> apply1，分别用 dependsOn 表达。',
    ],
    notes: ['外层不替代每个写任务自身的审批与校验。'],
  }),
  schema: WorkspaceRunBatchSchema,
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionBatchCapability,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    const batchInput: BatchInput = {
      tasks: input.tasks.map((task) => {
        if (task.op.kind === 'read') {
          const readInput = task.op.input
          return {
            id: task.id,
            dependsOn: task.dependsOn,
            resources: readInput.paths,
            op: {
              kind: 'custom',
              run: () =>
                readWorkspacePaths(kernel, ctx.workspace.getRootPath(), {
                  paths: readInput.paths,
                  range: readInput.range,
                  baseRevisions: readInput.baseRevisions,
                  maxBytes: readInput.maxBytes,
                  maxChars: readInput.maxChars,
                }),
            },
          }
        }
        return {
          id: task.id,
          dependsOn: task.dependsOn,
          op: task.op as BatchInput['tasks'][number]['op'],
        }
      }),
      concurrency: input.concurrency,
      stopOnError: input.stopOnError,
      atomic: input.atomic,
      mode: input.mode,
      conflictCheck: input.conflictCheck,
    }
    return runWorkspaceTool(wsTool.runBatch, () =>
      withApprovalContext(
        {
          execution: ctx.execution!,
          abortSignal: ctx.abortSignal,
        },
        () => kernel.runBatch(batchInput)
      )
    )
  },
}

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
