/**
 * WorkspaceKernelTools
 *
 * VelaTool wrappers for the @velaros/workspace kernel's 12 agent operations.
 * These replace the legacy CodingEditTools / CodingAdvancedEditTools /
 * FuzzyPatchTools / CodeSymbolTools with the kernel's native transaction model.
 *
 * 内核事务编辑流程：
 *   1. 准备编辑 —— 暂存操作、生成 diff，不写盘
 *   2. 校验 ——（可选）对事务运行校验器
 *   3. 应用编辑 —— 通过 revision 与锁检查后写入
 *   4. 回滚 —— 撤销已应用的事务
 *
 * All LLM-facing tool descriptions and schema `.describe()` strings in this module are in Chinese.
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
import type { VelaTool } from './Types'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineRecursiveTraversalInput,
  requiredResultLimit,
  ToolInputBoundMessages,
} from '@velaros/agent-runtime'
import { codingToolHelper } from './Tool'
import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import { withApprovalContext } from './Approval'

const BASE_REVISION_MISMATCH_AGENT_HINT =
  ' 提示：请重新通过「读文件」能力获取内容并限定 range/maxBytes 等上界，再基于本次返回的 snapshot.revision 准备新的编辑事务（勿沿用过期 revision）。'

function augmentRevisionMismatchMessage(error: unknown): void {
  if (!(error instanceof WorkspaceError) || error.reason !== 'BASE_REVISION_MISMATCH') {
    return
  }
  error.message = `${error.message}${BASE_REVISION_MISMATCH_AGENT_HINT}`
  error.suggestedNextAction ??=
    '请重新读取受影响路径，并用最新的 baseRevision 重建编辑事务准备步骤。'
}

const PREPARE_EDIT_TEXT_SNAPSHOT_HINT_ZH =
  ' 说明：若缺少文本快照，多为路径/targetId 未解析到可读文件，或对话里上一份「读文件」已被历史消毒替换为 stale:true 占位；请先 velaros_workspace_read（带界）取得正文与 revision，再调用本工具。'

/** 将内核 NOT_SUPPORTED（文本补丁快照相关）补充为对模型更友好的中文上下文。 */
function augmentPrepareEditSnapshotHints(error: unknown): void {
  if (!(error instanceof WorkspaceError) || error.reason !== 'NOT_SUPPORTED') {
    return
  }
  const msg = error.message
  if (msg.includes('cannot edit binary files')) {
    error.message = `${msg} 请改用非文本补丁流程处理该二进制文件。`
    error.suggestedNextAction ??=
      '避免对二进制路径使用 replace_text / insert_text 等文本类 operation。'
    return
  }
  if (msg.includes('loaded text snapshot')) {
    error.message = `${msg}${PREPARE_EDIT_TEXT_SNAPSHOT_HINT_ZH}`
    error.suggestedNextAction ??=
      '确认 operation.path、op.from 或 targetId；必要时重新 velaros_workspace_read 并用返回的 snapshot.revision 作为 baseRevision。'
  }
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
    '返回当前工作区内核状态：已加载插件、注册校验器、活跃文件锁、待提交/已提交事务数量以及适配器列表。' +
    '用于排查内核配置或确认插件是否生效。',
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
    '从工作区内核读取文本；返回 snapshot.revision 供后续编辑锚定。' +
    '只能二选一：path 读单文件，paths 批量读（共用同一 range/max 上界）。' +
    '必须用 range.endLine 和/或 maxBytes、maxChars 限制输出体积（整文件可读时可传较大 maxChars，例如 200000）。',
  schema: z
    .object({
      cwd: z.string().optional().describe('可选：工作区根下的子目录或允许范围内的绝对路径'),
      path: z.string().min(1).optional().describe('读单文件时的相对路径'),
      paths: z
        .array(z.string().min(1))
        .min(1)
        .max(20)
        .optional()
        .describe('批量相对路径；与 path 互斥'),
      range: z
        .object({
          startLine: optionalReadStartLine('可选，起始行（从 1 计）'),
          endLine: optionalReadEndLine('可选，结束行（从 1 计）'),
          startOffset: z.number().int().optional(),
          endOffset: z.number().int().optional(),
        })
        .optional(),
      baseRevision: z
        .string()
        .optional()
        .describe('期望的文件 revision（仅单文件读取）；若磁盘已变更则校验失败'),
      maxBytes: z
        .number()
        .int()
        .positive()
        .max(5 * 1024 * 1024)
        .optional()
        .describe('按行截取后的 UTF-8 字节上限'),
      maxChars: optionalReadMaxChars(
        500_000,
        '字符上限（内部按 maxBytes 落实）；大文件请显式设置，禁止无界读取'
      ),
    })
    .superRefine((value, ctx) => {
      const hasPath = !!value.path?.trim()
      const hasPaths = !!value.paths?.length
      if (hasPath === hasPaths) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['path'],
          message: '必须且只能提供 path 或 paths 其中之一',
        })
      }
      if (hasPaths && value.baseRevision) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['baseRevision'],
          message: 'baseRevision 仅在读取单个 path 时可用',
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
          message: '必须提供 range.endLine 和/或 maxBytes、maxChars，禁止无界返回',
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
    '仅搜索文件正文（ripgrep + 内核适配器）。只读。' +
    '匹配真实出现在某一行里的文本；不会在磁盘上按「目录名叫什么」来找文件夹，除非某文件里也写了这段字。' +
    '要找文件夹或路由路径（例如 pages/），应改用路径列出与按名过滤能力，并配合 query/glob 与 maxDepth。' +
    '类似 components/pages 的路径形关键词，在大量使用路径别名（@/、~/…）的仓库里常常整仓库都找不到字面量，容易误报空结果。' +
    '返回命中路径、行范围、片段、revision；可用 glob、extensions、path（子树根）、cwd 收窄范围。',
  schema: z.object({
    cwd: z.string().optional().describe('可选：先切换到工作区根下该子目录，再应用 path'),
    query: z
      .string()
      .min(1)
      .describe(
        '在文件内容里匹配的字面量或正则；不是文件系统路径过滤器。按路径或文件名发现请使用路径列出与过滤类能力'
      ),
    regex: z.boolean().optional().describe('为 true 时将 query 当作正则表达式'),
    caseSensitive: z.boolean().optional().describe('是否区分大小写（文本模式默认为 true）'),
    maxResults: z
      .number()
      .int()
      .positive()
      .max(500)
      .optional()
      .describe('全仓库最多返回多少条命中'),
    glob: z.string().optional().describe('Glob 过滤，例如 *.ts、**/*.spec.ts'),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('只搜这些扩展名，例如 ts、tsx（会转成 **/*.ext 形式的 glob）'),
    path: z
      .string()
      .optional()
      .describe('相对子树根：只在该目录树下搜正文；仍是内容搜索，不是列目录'),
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
            hint: '结果已截断（触达条数上限）；请收窄 glob/path/extensions 或增大 maxResults，优先缩小范围再分页手工搜。',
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
    '在工作区内核根下列目录或按路径发现文件/文件夹。' +
    '不带 query/glob/extensions：列出某一目录（可选递归）。' +
    '带上 query/glob/extensions：按文件名、目录名或路径片段匹配——例如找 pages/、路由文件；正文搜索无法按目录名发现。' +
    '必须传 limit；使用过滤条件时 schema 要求必须传 maxDepth，深度要足以到达目标目录（如 src/renderer/src/pages）。',
  schema: z
    .object({
      cwd: z.string().optional(),
      path: z.string().optional().describe('相对工作区根的起点目录；默认 "."'),
      recursive: z.boolean().optional(),
      maxDepth: z
        .number()
        .int()
        .positive()
        .max(12)
        .optional()
        .describe(
          '从 path 起算的遍历深度；在使用 query、glob 或 extensions 时必填——嵌套深的仓库通常需要较大深度（常见 ≥8）'
        ),
      limit: requiredResultLimit(500, '最多返回多少条'),
      query: z
        .string()
        .optional()
        .describe(
          '发现模式下的路径/名称子串过滤（需配合 maxDepth）；匹配文件名或路径片段，不搜文件内部正文'
        ),
      glob: z
        .string()
        .min(1)
        .optional()
        .describe('路径发现用 glob，例如 **/pages/**；与其他过滤条件一并使用时需 maxDepth'),
      extensions: z
        .array(z.string().min(1))
        .max(20)
        .optional()
        .describe('扩展名过滤，例如 ts、tsx'),
      entryTypes: z
        .array(z.enum(['file', 'directory']))
        .max(2)
        .optional()
        .describe('路径搜索时要返回的类型：文件、目录或二者'),
      pathMatchMode: z
        .enum(['contains', 'exact', 'fuzzy'])
        .optional()
        .describe('路径匹配方式：包含、精确或模糊'),
    })
    .superRefine(refineRecursiveTraversalInput)
    .superRefine((value, ctx) => {
      const hasFilters = !!(value.query?.trim() || value.glob?.trim() || value.extensions?.length)
      if (hasFilters && typeof value.maxDepth !== 'number') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxDepth'],
          message: '使用 query、glob 或 extensions 过滤时必须提供 maxDepth',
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
    '列出单文件中由适配器抽取的代码符号（函数、类、变量、类型等）。' +
    '在调用符号解析目标定位之前可用于列出并锁定要编辑的符号。',
  schema: z.object({
    path: z.string().min(1).describe('相对工作区根的文件路径'),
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
    '把用户或模型给出的目标（符号名、行范围或文本锚点）解析成带版本的 targetId。' +
    '后续编辑事务准备应优先使用返回的 targetId，而不是裸行号，以便文件在中间被改动后仍能对准。',
  schema: z.object({
    path: z.string().min(1).describe('相对工作区根的文件路径'),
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
    '基于已解析目标构建紧凑、带版本的 EvidencePack（证据包），汇总符号周边代码、导入等与补丁相关的上下文。' +
    '将证据包 id 传入编辑事务准备步骤可提高补丁质量。',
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
    '将一项或多项编辑操作暂存为事务并返回完整 diff；不写盘。提交写入请再调用编辑事务提交能力。\n\n' +
    '支持的操作类型（operation 字段内的 type）：\n' +
    '  • replace_text    — 替换唯一文本片段（oldText → newText）；适合精确修改\n' +
    '  • replace_symbol  — 按符号名整体替换函数/类等\n' +
    '  • insert_text     — 在锚点前/后插入文本\n' +
    '  • delete_text     — 删除唯一文本片段\n' +
    '  • create_file     — 新建文件（overwrite:true 可覆盖）\n' +
    '  • delete_file     — 删除文件\n' +
    '  • rename_file     — 移动/重命名文件\n' +
    '  • add_import      — 添加 import（会去重）\n' +
    '  • remove_import   — 移除 import\n' +
    '  • json_patch      — 应用 RFC 6902 JSON Patch\n\n' +
    '建议传入证据包构建步骤返回的 evidenceId。dryRun:true 可只看 diff 而不真正暂存事务。\n\n' +
    '若对话历史中「读文件」曾被标记 stale:true（正文被替换为占位），必须先重新读取并取得 revision，再调用本工具生成文本补丁。',
  schema: z.object({
    operations: z
      .array(
        z.object({
          operation: z.record(z.string(), z.unknown()).describe('具体操作对象，含 type 与参数'),
          targetId: z.string().optional().describe('由符号解析目标定位得到的 targetId'),
          constraints: z.record(z.string(), z.unknown()).optional(),
          reason: z.string().optional(),
        })
      )
      .min(1),
    evidenceId: z.string().optional(),
    baseRevision: z
      .string()
      .optional()
      .describe(
        '期望的文件 revision（来自最近一次带版本快照的读文件）；若磁盘已变更则拒绝并返回 BASE_REVISION_MISMATCH'
      ),
    dryRun: z.boolean().optional().default(false),
    cwd: z.string().optional().describe('可选：覆盖当前工作目录'),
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
        augmentPrepareEditSnapshotHints(error)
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
    '提交已通过编辑事务准备暂存的事务：在校验 revision、获取文件锁后写入变更。' +
    '高风险编辑通常在 prepare 阶段由用户审 diff；同一事务 apply 时一般不再重复弹确认。' +
    '返回已变更文件列表及新的 revision。',
  schema: z.object({
    transactionId: z.string().min(1).describe('编辑事务准备步骤返回的事务 ID'),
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
        () => kernel.applyEdit(input)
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
    '对已暂存事务或一组路径运行已注册校验器（语法、ESLint、Prettier、tsc、自定义命令等）。' +
    '适合放在编辑事务准备与编辑事务提交之间，写盘前确认安全性。' +
    '返回各校验器的诊断信息。',
  schema: z.object({
    transactionId: z.string().optional().describe('校验指定暂存事务'),
    paths: z.array(z.string()).optional().describe('仅校验这些相对路径'),
    postconditions: z
      .array(z.object({ type: z.string(), value: z.unknown() }))
      .optional()
      .describe('额外后置条件检查'),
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
    '回滚一项已应用的事务，按存储的补丁历史把受影响文件恢复到事务前状态。' +
    '仅 status 为已应用的事务可回滚。返回已恢复文件列表。',
  schema: z.object({
    transactionId: z.string().min(1).describe('先前已成功 apply 的事务 ID'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    return kernel.rollback(input)
  },
}

interface WorkspaceDiffResult {
  diff: string
  changedFiles: string[]
  changedLines: number
}

function combineWorkspaceDiffResults(results: WorkspaceDiffResult[]): WorkspaceDiffResult {
  return {
    diff: results
      .map((result) => result.diff)
      .filter(Boolean)
      .join('\n'),
    changedFiles: [...new Set(results.flatMap((result) => result.changedFiles))],
    changedLines: results.reduce((sum, result) => sum + result.changedLines, 0),
  }
}

/** velaros_workspace_diff */
const workspaceDiff: VelaTool<{ transactionId?: string; sessionTransactionIds?: string[] }> = {
  description:
    '返回指定暂存或已应用事务的统一 diff，便于在 apply 前审阅或事后核对改动。' +
    'Orchestrator 模式下必须传 transactionId 或 sessionTransactionIds，避免读取全局事务 diff。',
  schema: z.object({
    transactionId: z.string().optional().describe('要查看的事务 ID'),
    sessionTransactionIds: z
      .array(z.string().min(1))
      .optional()
      .describe('仅查看当前 orchestrator 会话登记过的事务 ID 集合'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    if (input.sessionTransactionIds?.length) {
      const results = await Promise.all(
        input.sessionTransactionIds.map((transactionId) => kernel.diff({ transactionId }))
      )
      return combineWorkspaceDiffResults(results)
    }
    return kernel.diff({ transactionId: input.transactionId })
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
    '按依赖关系（DAG）批量执行内核任务（read / search / resolve / prepare / apply / validate），并发度有上限。' +
    'atomic:true 时任一任务失败可回滚本轮已应用写入。适合可多路并行、彼此依赖清晰的多文件重构。',
  schema: z.object({
    tasks: z
      .array(
        z.object({
          id: z.string().describe('本批次内唯一任务 ID'),
          type: z
            .string()
            .describe('任务类型：read | search | resolve | prepare | apply | validate'),
          input: z.record(z.string(), z.unknown()).describe('该类型任务对应的输入参数'),
          dependsOn: z.array(z.string()).optional().describe('须先完成的先行任务 ID 列表'),
        })
      )
      .min(1),
    concurrency: z.number().int().optional().describe('最大并发任务数（默认 4）'),
    atomic: z.boolean().optional().describe('失败时是否整批回滚已应用部分'),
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
      () => kernel.runBatch(input as unknown as BatchInput)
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
