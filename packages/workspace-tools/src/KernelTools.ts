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

import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { ToolCapabilitySchema } from '@velaros/core/types'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineRecursiveTraversalInput,
  requiredResultLimit,
  ToolInputBoundMessages,
} from '@velaros/core/utils/ToolInputBounds'
import type {
  BatchInput,
  BuildEvidencePackInput,
  PrepareEditInput,
  ValidateInput,
} from '@velaros/workspace'
import { WorkspaceError } from '@velaros/workspace'

import { withApprovalContext } from './Approval'
import {
  buildWorkspaceMutationSkippedResult,
  prepareWorkspaceMutation,
  runWithDirectory,
} from './Helpers'
import { codingToolHelper } from './Tool'
import { attachSystemToolSuggestion } from './ToolRequirements'
import type { VelaTool } from './Types'

const wsTool = WorkspaceKernelToolNames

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
  ` 说明：若缺少文本快照，多为路径/targetId 未解析到可读文件，或对话里上一份「读文件」已被历史消毒替换为 stale:true 占位；请先 ${wsTool.read}（带界）取得正文与 revision，再调用本工具。`

interface ToolDescriptionSpec {
  purpose: string
  useWhen: string[]
  doNotUseWhen: string[]
  howToUse: string[]
  examples: string[]
  notes?: string[]
}

function toolDescription(spec: ToolDescriptionSpec): string {
  const section = (title: string, items: string[]) =>
    `${title}：\n${items.map((item) => `- ${item}`).join('\n')}`

  return [
    `用途：${spec.purpose}`,
    section('适合', spec.useWhen),
    section('不适合/禁止', spec.doNotUseWhen),
    section('用法', spec.howToUse),
    section('示例', spec.examples),
    ...(spec.notes && !spec.notes.isEmpty ? [section('注意', spec.notes)] : []),
  ].join('\n\n')
}

const WorkspaceReadCapability = {
  effectKind: 'read',
  readScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'none' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'none',
    arbitraryRead: true,
  },
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay'],
  reason: 'workspace inspection',
} satisfies ToolCapabilitySchema

const WorkspaceTransactionPrepareCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    requiresWorkspaceSwitchForExternalCwd: true,
    mutation: 'transaction-prepare',
  },
  canReadArbitrarySource: false,
  canMutateWorkspace: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'prepare workspace transaction',
} satisfies ToolCapabilitySchema

const WorkspaceTransactionApplyCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-apply',
  },
  transaction: { scopeFields: ['transactionId'] },
  canReadArbitrarySource: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'apply workspace transaction',
} satisfies ToolCapabilitySchema

const WorkspaceTransactionRollbackCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-rollback',
  },
  transaction: { scopeFields: ['transactionId'] },
  canReadArbitrarySource: false,
  concurrency: 'unsafe',
  phaseHints: ['Mutate'],
  reason: 'rollback workspace transaction',
} satisfies ToolCapabilitySchema

const WorkspaceTransactionValidateCapability = {
  effectKind: 'read',
  readScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'none' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-validate',
    arbitraryRead: true,
  },
  transaction: { scopeFields: ['transactionId'], preApplyValidationWhenScoped: true },
  concurrency: 'safe',
  phaseHints: ['Discovery', 'Replay', 'Mutate'],
  reason: 'workspace transaction or path validation',
} satisfies ToolCapabilitySchema

const WorkspaceTransactionInspectCapability = {
  effectKind: 'transaction_inspect',
  readScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'none' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-inspect',
  },
  transaction: { scopeFields: ['transactionId', 'sessionTransactionIds'] },
  concurrency: 'safe',
  phaseHints: ['Mutate', 'Verify'],
  reason: 'workspace transaction diff inspection',
} satisfies ToolCapabilitySchema

const WorkspaceTransactionBatchCapability = {
  effectKind: 'write',
  readScopes: ['workspace'],
  writeScopes: ['workspace'],
  filesystem: { read: 'workspace', write: 'workspace' },
  workspace: {
    requiresActiveProject: true,
    mutation: 'transaction-batch',
  },
  concurrency: 'unsafe',
  disabledInOrchestrator: true,
  phaseHints: [],
  reason: 'workspace batch mixes read, write and validation phases',
} satisfies ToolCapabilitySchema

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
      `确认 operation.path、op.from 或 targetId；必要时重新 ${wsTool.read} 并用返回的 snapshot.revision 作为 baseRevision。`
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
  description: toolDescription({
    purpose: '返回当前工作区内核状态，包括 root、事务数、target 数、活跃文件锁、插件、适配器和校验器。',
    useWhen: [
      '需要确认当前活跃工作区、内核是否初始化、插件/校验器/适配器是否加载。',
      '需要排查是否存在活跃文件锁或未清理的事务计数。',
    ],
    doNotUseWhen: [
      '不要用它读取文件内容、查看 diff 或修改文件。',
      '不要把返回值当作持续订阅；它只是调用瞬间的状态快照。',
    ],
    howToUse: ['无参数调用。根据返回的 locks、transactions、plugins 等字段决定下一步排查或编辑动作。'],
    examples: ['检查当前 root 与 locks，确认同一路径是否正被某个 apply/rollback 短暂持锁。'],
  }),
  schema: z.object({}),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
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
  description: toolDescription({
    purpose: '读取工作区内文本快照，并返回 content、path、range 与 snapshot.revision，供后续编辑按版本锚定。',
    useWhen: [
      '编辑前需要查看文件正文或取得最新 revision。',
      '收到 BASE_REVISION_MISMATCH、stale:true 占位或怀疑文件已被其他线程改动时，需要重新读取。',
      '需要批量读取少量文件，且这些文件可以共用同一个 range/max 上界。',
    ],
    doNotUseWhen: [
      '禁止无界读取；必须提供 range.endLine、maxBytes 或 maxChars。',
      `不要用它按文件名/目录名发现路径；改用 ${wsTool.listFiles}。`,
      '不要读取二进制文件或巨大日志的整文件内容；先用 range/max 限制。',
      '不要沿用对话历史里 stale:true 的旧正文准备编辑。',
    ],
    howToUse: [
      'path 与 paths 必须且只能二选一；path 读单文件，paths 批量读。',
      '单文件读取可传 baseRevision 做版本校验；批量读取不能传 baseRevision。',
      '大文件优先用 range 限定行号，再用 maxChars/maxBytes 兜底。',
    ],
    examples: [
      '读单文件前 120 行：path="src/app.ts", range={ startLine:1, endLine:120 }, maxChars=50000。',
      'revision 不一致后：重新读取同一路径并用返回的新 snapshot.revision 准备下一次编辑。',
    ],
  }),
  schema: z
    .object({
      cwd: z
        .string()
        .optional()
        .describe('可选：当前工作区根下的子目录；指向其它项目时会先请求切换工作区'),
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
      const hasPaths = !!value.paths && !value.paths.isEmpty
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
      if (isNumber(value.range?.startLine) &&isNumber(endLine) &&
        value.range.startLine > endLine
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['range', 'endLine'],
          message: ToolInputBoundMessages.lineRangeOrder,
        })
      }
      const hasBound =isNumber(endLine) ||isNumber(value.maxBytes) ||isNumber(value.maxChars)
      if (!hasBound) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['maxBytes'],
          message: '必须提供 range.endLine 和/或 maxBytes、maxChars，禁止无界返回',
        })
      }
    }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const maxBytes = input.maxBytes ?? input.maxChars
    const range = input.range
    try {
      const readOne = async () => {
        const kernel = await requireKernel(ctx)
        if (input.paths && !input.paths.isEmpty) {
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
  description: toolDescription({
    purpose: '只搜索文件正文，返回命中路径、行范围、片段和 revision；底层使用 ripgrep 与工作区内核适配器。',
    useWhen: [
      '需要查找真实出现在源码、配置或文档里的字符串/正则。',
      '需要确认 replace_text/delete_text 的 oldText 是否唯一。',
      '需要用 glob、extensions 或 path 将内容搜索限制在某个子树。',
    ],
    doNotUseWhen: [
      `不要用它按目录名、文件名或路由路径发现文件；改用 ${wsTool.listFiles}。`,
      '不要把 components/pages 这类路径片段当作正文搜索条件，除非文件内容里确实会写出该字面量。',
      '避免在整仓库运行过宽正则；先用 path/glob/extensions/maxResults 收窄。',
    ],
    howToUse: [
      'query 是正文里的字面量；regex:true 时按正则解释。',
      '用 path 指定相对子树根，用 glob/extensions 过滤文件集合，用 maxResults 控制返回量。',
      'caseSensitive 控制大小写；不确定时先用较窄 query 搜，再扩大范围。',
    ],
    examples: [
      '查找某个导入来源：query="from \\"@/lib/api\\"", extensions=["ts","tsx"], maxResults=50。',
      '验证唯一旧文本：query="function normalizePath", path="packages/workspace/src", maxResults=10。',
    ],
  }),
  schema: z.object({
    cwd: z
      .string()
      .optional()
      .describe('可选：当前工作区根下的子目录；指向其它项目时会先请求切换工作区'),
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
  capabilities: WorkspaceReadCapability,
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
        include: !include.isEmpty ? include : undefined,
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
  description: toolDescription({
    purpose: '在工作区根下列目录，或按路径/文件名/目录名/glob/扩展名发现文件与目录。',
    useWhen: [
      '需要找文件、目录、路由路径或某类扩展名文件。',
      '需要列出某个目录的直接子项或有限深度子树。',
      '内容搜索找不到路径形关键词时，需要改按路径发现。',
    ],
    doNotUseWhen: [
      `不要用它搜索文件正文；改用 ${wsTool.search}。`,
      '不要递归遍历时省略 limit；使用 query、glob 或 extensions 时必须提供 maxDepth。',
      '不要假设默认深度能到达深层目录；maxDepth 要覆盖目标路径深度。',
    ],
    howToUse: [
      '不带 query/glob/extensions 时是列目录模式；path 默认 "."，recursive/maxDepth 控制遍历。',
      '带 query/glob/extensions 时是发现模式；schema 要求提供 maxDepth，可用 entryTypes 限定 file/directory。',
      '用 pathMatchMode 在 contains、exact、fuzzy 间选择路径匹配策略。',
    ],
    examples: [
      '找 pages 目录：query="pages", entryTypes=["directory"], maxDepth=10, limit=50。',
      '找测试文件：glob="**/*.test.ts", maxDepth=12, limit=100。',
    ],
  }),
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
      if (hasFilters &&!isNumber(value.maxDepth)) {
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
  description: toolDescription({
    purpose: '列出单个文件中由适配器抽取的代码符号，例如函数、类、变量、类型等。',
    useWhen: [
      '准备按符号名定位、替换或插入代码，需要先确认 name/kind/container。',
      '需要在多个同名符号中选择正确的容器或类型。',
    ],
    doNotUseWhen: [
      `不要用它搜索任意正文或跨文件查找；正文用 ${wsTool.search}，路径用 ${wsTool.listFiles}。`,
      `不要假设所有语言/文件都有适配器符号；无符号时改用 ${wsTool.read}、${wsTool.search} 或 ${wsTool.resolveTarget} 的文本锚点。`,
    ],
    howToUse: [
      `传入相对工作区根的 path。根据返回的符号信息再调用 ${wsTool.resolveTarget} 或 ${wsTool.prepareEdit} 的符号类 operation。`,
    ],
    examples: ['在修改 parseConfig 前，先对 path="src/config.ts" 列符号，确认 parseConfig 的 kind 与 container。'],
  }),
  schema: z.object({
    path: z.string().min(1).describe('相对工作区根的文件路径'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceReadCapability,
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
  description: toolDescription({
    purpose: '把符号名、行范围或文本锚点解析成带版本的 targetId，用于后续证据收集和编辑事务。',
    useWhen: [
      '需要把用户描述的函数、类、片段或行范围变成稳定可引用目标。',
      '准备做符号级编辑、目标附近插入，或构建 EvidencePack。',
      '已知同文件可能被其他线程同时修改，并且能用符号/文本锚点表达目标时，用它减少裸行号漂移风险。',
    ],
    doNotUseWhen: [
      `不要用它发现文件路径或搜索正文全集；先用 ${wsTool.listFiles} 或 ${wsTool.search}。`,
      '不要在文件 revision 已变化后继续沿用旧 targetId；先 read 或重新 resolve。',
      '不要在有明确符号/唯一文本锚点时，为同文件并发场景选择裸行范围作为首选。',
    ],
    howToUse: [
      '传 path，并在 target 里提供 symbol、range 或 text；expectedMatches 可要求唯一或指定匹配数。',
      `将返回的 targetId 传给 ${wsTool.buildEvidence} 或 ${wsTool.prepareEdit}.operations[].targetId。`,
      '如果 expectedMatches 失败，先缩小 target 或重新读取上下文。',
    ],
    examples: [
      '按符号定位：target={ symbol:{ name:"runWithLease", kind:"function" } }, expectedMatches=1。',
      '按唯一文本锚点定位：target={ text:"const WorkspaceReadCapability =" }, expectedMatches=1。',
    ],
  }),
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
  capabilities: WorkspaceReadCapability,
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
  description: toolDescription({
    purpose: '基于已解析目标构建紧凑、带版本的 EvidencePack，汇总目标周边代码、导入、调用者等编辑上下文。',
    useWhen: [
      `准备复杂补丁，需要比单次 ${wsTool.read} 更聚焦的上下文。`,
      '符号级重构、跨文件修改或需要 imports/callers 信息时。',
      `希望把证据包 id 传入 ${wsTool.prepareEdit}，帮助补丁策略选择正确范围。`,
    ],
    doNotUseWhen: [
      `不要把它当作完整文件读取；需要正文细节时仍用 ${wsTool.read}。`,
      '简单一两行、上下文已足够明确的改动不必强制构建证据包。',
      '不要传过宽 editScope 让证据包变成低信号上下文。',
    ],
    howToUse: [
      `优先传 ${wsTool.resolveTarget} 返回的 targetId；也可传 path 作为较弱目标。`,
      'include 控制是否纳入 symbols、imports、callers；editScope.paths 限定涉及文件。',
      `把返回的 evidenceId 传给 ${wsTool.prepareEdit}.evidenceId。`,
    ],
    examples: [
      '替换函数实现前：target={ targetId }, include={ symbols:true, imports:true }, editScope={ paths:["src/a.ts"] }。',
    ],
  }),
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
  capabilities: WorkspaceReadCapability,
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
  description: toolDescription({
    purpose: `将一项或多项编辑操作暂存为事务并返回完整 diff；本工具不写盘，真正写入由 ${wsTool.applyEdit} 完成。`,
    useWhen: [
      '已经读取到足够上下文和最新 revision，需要生成可审阅的补丁事务。',
      '常规单线程/无已知同文件并发时，选择最贴合语义、最清楚、最容易验证的 operation。',
      '只有当上下文明确知道其他项目线程、session 线程或 team worker 正在/可能同时修改同一文件时，才优先选择排队后更容易安全重放的 operation。',
      '需要先 dryRun:true 查看 diff，或传 evidenceId 提高复杂编辑的定位质量。',
    ],
    doNotUseWhen: [
      '不要把“排队友好”当成所有编辑的默认偏好；如果只有自己在改，按任务语义选最合适的工具即可。',
      '已知同文件并发且存在唯一 oldText、anchorText、符号名或 import 语义时，不要优先使用裸行号/range 这类容易漂移的定位。',
      '不要用 append_text/prepend_text 代替有明确结构位置的代码修改；它们只适合自然追加/前置的文本。',
      `不要使用 stale:true 占位或过期正文准备补丁；先 ${wsTool.read} 取得正文和 snapshot.revision。`,
      '不要用 create_file overwrite:true、delete_file 或 rename_file 表达普通文本修改，除非任务明确要求文件级操作。',
    ],
    howToUse: [
      `operations 每项包含 operation、可选 targetId、constraints、reason；targetId 来自 ${wsTool.resolveTarget}。`,
      'operation.type 可用：replace_text、delete_text、insert_text、insert_text_at_anchor、append_text、prepend_text、replace_symbol、insert_before_symbol、insert_after_symbol、add_import、remove_import、create_file、delete_file、rename_file、json_patch、custom。',
      '排队可重放候选：replace_text(oldText 唯一)、delete_text(oldText 唯一)、符号类 operation、insert_text_at_anchor(anchorText 唯一)、add_import/remove_import、append_text/prepend_text。apply 时若 revision 已变，内核会尝试在最新快照上重放；失败会要求重新读取。',
      '非并发或不适合重放时，可以使用更直接的 targetId/range/json_patch/custom；关键是 diff 要准确、可审阅。',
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
    cwd: z
      .string()
      .optional()
      .describe('可选：当前工作区根下的子目录；指向其它项目时会先请求切换工作区'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionPrepareCapability,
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
  description: toolDescription({
    purpose: '提交已暂存的编辑事务；内核获取文件锁、检查 revision，并将补丁写入磁盘。',
    useWhen: [
      `${wsTool.prepareEdit} 已生成事务，diff 已审阅或风险可接受，准备真正写盘。`,
      `${wsTool.validate}/${wsTool.diff} 通过后需要完成事务。`,
      '多个线程提交同一文件时，可以让 apply 进入内核队列，由文件锁串行写入。',
    ],
    doNotUseWhen: [
      '不要直接用它创建或修改文件；它只能提交已有 transactionId。',
      '高风险 diff 未审阅、事务目标不明确或用户尚未授权时不要 apply。',
      `遇到 BASE_REVISION_MISMATCH 后不要重复提交同一过期事务；先重新 ${wsTool.read} 并准备事务。`,
    ],
    howToUse: [
      `传 ${wsTool.prepareEdit} 返回的 transactionId。`,
      '同一路径 apply 会排队持锁；如果等待期间文件 revision 变化，内核会对可重放 operation 尝试重放，否则报 BASE_REVISION_MISMATCH。',
      '读取返回的 changedFiles、oldRevisions、newRevisions；若有 rebasedFiles，继续编辑前重新读取这些文件。',
    ],
    examples: [
      '提交事务：transactionId="tx_abc123"。',
      '并发场景：两个 team worker apply 同一路径时，后到者等待锁；若补丁可安全重放则写入，否则提示重新读取。',
    ],
  }),
  schema: z.object({
    transactionId: z.string().min(1).describe('编辑事务准备步骤返回的事务 ID'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionApplyCapability,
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
  description: toolDescription({
    purpose: '对已暂存事务或一组路径运行工作区注册的校验器，返回诊断和检查结果。',
    useWhen: [
      `${wsTool.prepareEdit} 后、${wsTool.applyEdit} 前，需要确认语法、格式、类型或自定义检查是否通过。`,
      '修改后需要对一组路径做只读验证。',
      '需要用 postconditions 表达额外后置条件。',
    ],
    doNotUseWhen: [
      `不要把它当成读取文件内容或查看 diff 的工具；分别用 ${wsTool.read} 或 ${wsTool.diff}。`,
      '不要认为 validate 通过就等于业务逻辑完全正确；它只覆盖已注册校验器。',
      '不要用它修改文件；本工具只读。',
    ],
    howToUse: [
      '传 transactionId 校验某个暂存事务，或传 paths 校验指定相对路径。',
      'postconditions 可附加结构化条件；返回 ok、diagnostics、checks。',
      '如果返回错误诊断，重新读取相关上下文并准备修复事务。',
    ],
    examples: [
      '提交前校验事务：transactionId="tx_abc123"。',
      '校验两个文件：paths=["src/a.ts","src/b.ts"]。',
    ],
  }),
  schema: z.object({
    transactionId: z.string().optional().describe('校验指定暂存事务'),
    paths: z.array(z.string()).optional().describe('仅校验这些相对路径'),
    postconditions: z
      .array(z.object({ type: z.string(), value: z.unknown() }))
      .optional()
      .describe('额外后置条件检查'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionValidateCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    const result = await kernel.validate(input as ValidateInput)
    return attachSystemToolSuggestion(result, ctx)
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
    purpose: '回滚一项已应用的事务，按事务补丁历史恢复受影响文件。',
    useWhen: [
      '刚 apply 的事务需要撤销。',
      '验证或用户反馈确认某个已应用事务不应保留。',
    ],
    doNotUseWhen: [
      '不要用它撤销非内核事务产生的手工改动或 git 改动。',
      '不要对未应用、未知或已经回滚的 transactionId 调用。',
      `如果同一路径在该事务后又有重要新改动，先用 ${wsTool.read} 或 ${wsTool.diff} 确认；回滚会写回事务记录中的旧内容。`,
    ],
    howToUse: [
      '传已成功 apply 的 transactionId。',
      '内核会对受影响路径加锁，回滚成功后返回 changedFiles。',
      `回滚后如需继续编辑，重新 ${wsTool.read} 相关文件取得最新 revision。`,
    ],
    examples: ['撤销刚应用的事务：transactionId="tx_abc123"。'],
  }),
  schema: z.object({
    transactionId: z.string().min(1).describe('先前已成功 apply 的事务 ID'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: WorkspaceTransactionRollbackCapability,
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
  description: toolDescription({
    purpose: '返回指定事务或会话事务集合的统一 diff、变更文件和变更行数。',
    useWhen: [
      `${wsTool.applyEdit} 前需要审阅 ${wsTool.prepareEdit} 生成的补丁。`,
      `${wsTool.applyEdit} 后需要核对某个事务的改动范围。`,
      'orchestrator/team 会话中需要只查看本会话登记过的事务集合。',
    ],
    doNotUseWhen: [
      `不要用它读取文件当前完整内容；用 ${wsTool.read}。`,
      'Orchestrator 模式下不要省略 transactionId 或 sessionTransactionIds，避免读取全局事务 diff。',
      `如果 ${wsTool.applyEdit} 返回 rebasedFiles 且需要继续编辑，不要只看旧 diff；重新 ${wsTool.read} 实际文件。`,
    ],
    howToUse: [
      '传 transactionId 查看单个事务。',
      '传 sessionTransactionIds 合并查看当前会话内多个事务。',
      '返回 diff 可用于人工审阅、风险判断或生成验证摘要。',
    ],
    examples: [
      '查看单个事务 diff：transactionId="tx_abc123"。',
      '查看会话内多个事务：sessionTransactionIds=["tx_a","tx_b"]。',
    ],
  }),
  schema: z.object({
    transactionId: z.string().optional().describe('要查看的事务 ID'),
    sessionTransactionIds: z
      .array(z.string().min(1))
      .optional()
      .describe('仅查看当前 orchestrator 会话登记过的事务 ID 集合'),
  }),
  permissions: ['fs:read'],
  capabilities: WorkspaceTransactionInspectCapability,
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const kernel = await requireKernel(ctx)
    if (input.sessionTransactionIds && !input.sessionTransactionIds.isEmpty) {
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
  description: toolDescription({
    purpose: '按依赖关系 DAG 批量执行内核任务，并用 concurrency 控制并发度；可选 atomic 回滚本轮已应用写入。',
    useWhen: [
      '多文件重构中有清晰依赖链，想把 read/search/resolve/prepare/apply/validate 编排成批处理。',
      '多个只读任务可以并发，写任务依赖关系明确。',
      '需要 atomic:true 在批次失败时尽量回滚本轮已经应用的事务。',
    ],
    doNotUseWhen: [
      '简单单文件编辑不要使用 batch；直接 read/prepare/diff/validate/apply 更清楚。',
      '需要逐步让用户审阅每个 diff 或处理交互式决策时不要把全部步骤塞进 batch。',
      '不要用 batch 逃避同文件并发设计；已知同文件并发时仍要在 prepare 里选合适的可重放 operation，并用 dependsOn 表达真实依赖。',
    ],
    howToUse: [
      'tasks 每项包含 id、type、input、可选 dependsOn；type 可为 read、search、resolve、prepare、apply、validate。',
      '用 dependsOn 串起 prepare -> validate/diff -> apply 等顺序；相互独立的只读任务可并发。',
      'concurrency 限制同时运行任务数；atomic:true 时失败会尝试回滚本批已应用事务。',
    ],
    examples: [
      '并行读取两个文件后分别准备补丁：readA/readB 无依赖，prepareA 依赖 readA，prepareB 依赖 readB。',
      '同一事务链：prepare1 -> validate1 -> apply1，分别用 dependsOn 表达。',
    ],
  }),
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
  capabilities: WorkspaceTransactionBatchCapability,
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
  [wsTool.status]: workspaceStatus,
  [wsTool.read]: workspaceRead,
  [wsTool.search]: workspaceSearch,
  [wsTool.listFiles]: workspaceListFiles,
  [wsTool.symbols]: workspaceSymbols,
  [wsTool.resolveTarget]: workspaceResolveTarget,
  [wsTool.buildEvidence]: workspaceBuildEvidence,
  [wsTool.prepareEdit]: workspacePrepareEdit,
  [wsTool.applyEdit]: workspaceApplyEdit,
  [wsTool.validate]: workspaceValidate,
  [wsTool.rollback]: workspaceRollback,
  [wsTool.diff]: workspaceDiff,
  [wsTool.runBatch]: workspaceRunBatch,
}
