import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredPositiveMaxDepth,
  requiredResultLimit,
} from '../../utils/ToolInputBoundHelper'
import { runWithDirectory } from './CodingToolHelpers'

/** 列出目录内容，是进入陌生工作区时的第一层结构探查工具。 */
const listFiles: VelaTool<{
  path?: string
  cwd?: string
  recursive?: boolean
  maxDepth?: number
  limit: number
}> = {
  description:
    '列出当前工作区中的文件和目录。' +
    '在读取或编辑文件之前，用它先探索代码库结构。' +
    '必须显式传入 limit；如果要递归，还必须传 maxDepth。',
  schema: z
    .object({
      path: z.string().optional().describe('相对于工作区根目录的目录路径，默认是 "."'),
      cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
      recursive: z.boolean().optional().describe('是否递归进入子目录'),
      maxDepth: z.number().int().positive().max(10).optional().describe('递归时允许的最大深度'),
      limit: requiredResultLimit(500, '最多返回多少个条目'),
    })
    .superRefine(refineRecursiveTraversalInput),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ path, cwd, recursive, maxDepth, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, async () => {
      // 多取 1 条作为 sentinel，用于判断结果是否被 limit 截断。
      const entriesWithSentinel = await ctx.workspace.listFiles({
        path,
        recursive,
        maxDepth,
        limit: limit + 1,
      })
      const truncated = entriesWithSentinel.length > limit
      const entries = truncated ? entriesWithSentinel.slice(0, limit) : entriesWithSentinel
      return {
        // 返回当前 rootPath，方便模型确认 cwd 切换后的真实工作区。
        rootPath: ctx.workspace.getRootPath(),
        count: entries.length,
        truncated,
        entries,
      }
    })
  },
}

/** 按路径关键词、glob 或扩展名查找文件。 */
const findFiles: VelaTool<{
  query?: string
  cwd?: string
  path?: string
  glob?: string
  limit: number
  maxDepth: number
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
  extensions?: string[]
}> = {
  description:
    '在工作区内按路径搜索文件或目录。' +
    '默认使用模糊匹配；也可以用 glob 做精确文件模式搜索。' +
    '当你知道要找的模块、目录或文件名，但不知道精确位置时使用它。' +
    '必须显式传入 limit 和 maxDepth 来限制搜索范围。' +
    '如果只是列出目录内容而不需要 query、glob 或 extensions，请使用 list_files。',
  schema: z
    .object({
      query: z.string().optional().describe('可选的路径关键词；默认使用模糊匹配'),
      cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
      path: z.string().optional().describe('可选的起始目录路径，相对于工作区根目录'),
      glob: z
        .string()
        .min(1)
        .optional()
        .describe('可选的 glob 路径模式，例如 *.ts、**/*.spec.ts 或 src/**/*.json'),
      limit: requiredResultLimit(500, '最多返回多少个匹配文件'),
      maxDepth: requiredPositiveMaxDepth(12, '从起始目录向下搜索的最大深度'),
      entryTypes: z
        .array(z.enum(['file', 'directory']))
        .max(2)
        .optional()
        .describe('要返回的路径类型；默认同时返回文件和目录'),
      pathMatchMode: z
        .enum(['contains', 'exact', 'fuzzy'])
        .optional()
        .describe('路径匹配方式；默认 fuzzy'),
      extensions: z
        .array(z.string().min(1))
        .max(20)
        .optional()
        .describe('可选的文件扩展名；对目录结果不生效，例如 ts、tsx、md'),
    })
    .refine(
      (value) => !!value.query?.trim() || !!value.glob?.trim() || !!value.extensions?.length,
      '至少提供 query、glob 或 extensions 其中之一'
    ),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (
    { query, cwd, path, glob, limit, maxDepth, entryTypes, pathMatchMode, extensions },
    ctx
  ) => {
    ctx.abortSignal.throwIfAborted()
    // 搜索在 cwd 视角内运行，workspace 层负责解析相对路径。
    const entries = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findFiles({
        query,
        path,
        glob,
        limit,
        maxDepth,
        entryTypes,
        pathMatchMode,
        extensions,
      })
    )
    // 原始 entries 可能很大，工具结果只保留精简字段和截断提示。
    const { results, truncated } = codingToolHelper.limitResults(
      entries.map((entry) => ({ path: entry.path, type: entry.type })),
      20
    )
    return {
      count: entries.length,
      truncated,
      entries: results,
    }
  },
}

/** 按范围读取单个文件。 */
const readFile: VelaTool<{
  cwd?: string
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description:
    '从工作区读取文本文件。' +
    '必须显式传入 endLine 或 maxChars 来限制返回范围。' +
    '返回 hasMore=true 时，必须用返回的 nextStartLine 继续读完，不得基于不完整的结果停下。' +
    '如果要一次读取整个文件，传 maxChars: 200000。' +
    '需要同时读多个相关文件时使用 read_files。',
  schema: z
    .object({
      cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
      path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
      startLine: optionalReadStartLine('可选的起始行号，从 1 开始'),
      endLine: optionalReadEndLine('可选的结束行号，从 1 开始；不传时必须改为传 maxChars'),
      maxChars: optionalReadMaxChars(200000, '可选的最大返回字符数，会在行号裁剪后再截断内容'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, path, startLine, endLine, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // schema 已保证 endLine 或 maxChars 至少存在一个，避免整文件无界读取。
    return runWithDirectory(ctx, cwd, () =>
      ctx.workspace.readFile(path, startLine, endLine, maxChars)
    )
  },
}

/** 按同一范围批量读取多个文件。 */
const readFiles: VelaTool<{
  cwd?: string
  paths: string[]
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description:
    '一次读取多个工作区文本文件。' +
    '当你需要同时理解多个相关文件时使用。' +
    '必须显式传入 endLine 或 maxChars 来限制每个文件的返回长度。' +
    '单个文件返回 hasMore=true 时，用 nextStartLine 继续读取该文件后续内容。' +
    '如果要一次读取完整文件，传 maxChars: 200000。',
  schema: z
    .object({
      cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
      paths: z.array(z.string().min(1)).min(1).max(20).describe('文件路径列表，相对于工作区根目录'),
      startLine: optionalReadStartLine('可选的起始行号，会应用到每个文件'),
      endLine: optionalReadEndLine('可选的结束行号，会应用到每个文件；不传时必须改为传 maxChars'),
      maxChars: optionalReadMaxChars(200000, '可选的最大返回字符数，会应用到每个文件'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, paths, startLine, endLine, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 批量读取用于同时理解相关文件，仍由上界参数限制每个文件的返回体积。
    const files = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.readFiles(paths, startLine, endLine, maxChars)
    )
    return {
      count: files.length,
      files,
    }
  },
}

/** 在工作区文件内容中搜索文本或正则。 */
const searchInFiles: VelaTool<{
  cwd?: string
  query: string
  path?: string
  limit: number
  caseSensitive?: boolean
  regex?: boolean
  glob?: string
  contextLines?: number
  extensions?: string[]
  maxResultsPerFile: number
}> = {
  description:
    '在工作区文件中搜索文本，并返回匹配的文件路径、行号和片段。' +
    '可用 glob 缩小文件范围，contextLines 返回匹配附近上下文。' +
    '必须显式传入 limit 和 maxResultsPerFile 来限制返回结果。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    query: z.string().min(1).describe('要搜索的文本内容'),
    path: z.string().optional().describe('可选的目录或文件路径，相对于工作区根目录'),
    limit: requiredResultLimit(100, '最多返回多少个匹配'),
    caseSensitive: z.boolean().optional().describe('搜索时是否区分大小写'),
    regex: z.boolean().optional().describe('是否把 query 当作正则表达式'),
    glob: z.string().min(1).optional().describe('可选的 glob 文件过滤，例如 *.ts 或 **/*.spec.ts'),
    contextLines: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe('每个匹配前后返回多少行上下文，默认 0，最多 5'),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的文件扩展名，例如 ts、tsx、md'),
    maxResultsPerFile: requiredResultLimit(20, '每个文件最多返回多少个匹配'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async (
    {
      cwd,
      query,
      path,
      limit,
      caseSensitive,
      regex,
      glob,
      contextLines,
      extensions,
      maxResultsPerFile,
    },
    ctx
  ) => {
    ctx.abortSignal.throwIfAborted()
    // 搜索参数全部透传给 workspace 层，那里负责 glob、扩展名和上下文行裁剪。
    const matches = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.searchInFiles({
        query,
        path,
        limit,
        caseSensitive,
        regex,
        glob,
        contextLines,
        extensions,
        maxResultsPerFile,
      })
    )
    // splitResults 会保留摘要字段，避免大量匹配把工具输出撑爆。
    const { results, truncated } = codingToolHelper.splitResults(matches, 15, (match) => ({
      path: match.path,
      line: match.line,
      column: match.column,
    }))
    return {
      count: matches.length,
      truncated,
      matches: results,
    }
  },
}

/** 文件检查类工具出口。 */
const codingFileInspectTools = {
  list_files: listFiles,
  find_files: findFiles,
  read_file: readFile,
  read_files: readFiles,
  search_in_files: searchInFiles,
}

export { codingFileInspectTools }
