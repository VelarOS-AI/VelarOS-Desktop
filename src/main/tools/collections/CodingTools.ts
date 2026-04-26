import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../ToolTypes'
import { codingToolHelper } from './utils/CodingToolHelper'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredPositiveMaxDepth,
  requiredResultLimit,
} from '../utils/ToolInputBoundHelper'
import {
  analyzeCommandExecution,
  buildBackgroundCommandConfirmationMessage,
} from '../utils/CommandExecutionPolicyHelper'

type CodingToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

async function runWithDirectory<T>(
  ctx: CodingToolContext,
  cwd: string | undefined,
  action: () => Promise<T>,
): Promise<T> {
  if (!cwd) {
    return action()
  }

  return ctx.workspace.runInDirectory(cwd, action)
}

function isSessionWorkspaceActive(ctx: CodingToolContext): boolean {
  return ctx.system.listWorkspaceRoots().some((entry) => entry.active && entry.source === 'session')
}

function isGitToolAvailable(ctx: CodingToolContext): boolean {
  return !isSessionWorkspaceActive(ctx)
}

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
    return runWithDirectory(
      ctx,
      cwd,
      async () => {
        const entries = await ctx.workspace.listFiles({ path, recursive, maxDepth, limit })
        return {
          rootPath: ctx.workspace.getRootPath(),
          count: entries.length,
          entries,
        }
      },
    )
  },
}

const findFiles: VelaTool<{
  query?: string
  cwd?: string
  path?: string
  limit: number
  maxDepth: number
  entryTypes?: Array<'file' | 'directory'>
  pathMatchMode?: 'contains' | 'exact' | 'fuzzy'
  extensions?: string[]
}> = {
  description:
    '在工作区内按路径搜索文件或目录。' +
    '默认使用模糊匹配；当你知道要找的模块、目录或文件名，但不知道精确位置时使用它。' +
    '必须显式传入 limit 和 maxDepth 来限制搜索范围。',
  schema: z.object({
    query: z.string().optional().describe('可选的路径关键词；默认使用模糊匹配'),
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().optional().describe('可选的起始目录路径，相对于工作区根目录'),
    limit: requiredResultLimit(500, '最多返回多少个匹配文件'),
    maxDepth: requiredPositiveMaxDepth(12, '从起始目录向下搜索的最大深度'),
    entryTypes: z.array(z.enum(['file', 'directory'])).max(2).optional().describe('要返回的路径类型；默认同时返回文件和目录'),
    pathMatchMode: z.enum(['contains', 'exact', 'fuzzy']).optional().describe('路径匹配方式；默认 fuzzy'),
    extensions: z.array(z.string().min(1)).max(20).optional().describe('可选的文件扩展名；对目录结果不生效，例如 ts、tsx、md'),
  }).refine(
    (value) => !!value.query?.trim() || !!value.extensions?.length,
    '至少提供 query 或 extensions 其中之一',
  ),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, cwd, path, limit, maxDepth, entryTypes, pathMatchMode, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const entries = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.findFiles({ query, path, limit, maxDepth, entryTypes, pathMatchMode, extensions }),
    )
    const { results, truncated } = codingToolHelper.limitResults(
      entries.map((entry) => ({ path: entry.path, type: entry.type })),
      20,
    )
    return {
      count: entries.length,
      truncated,
      entries: results,
    }
  },
}

const findSymbols: VelaTool<{
  query?: string
  cwd?: string
  path?: string
  limit: number
  exportedOnly?: boolean
  kinds?: Array<'class' | 'enum' | 'export' | 'function' | 'interface' | 'type' | 'variable'>
  extensions?: string[]
}> = {
  description:
    '在源码文件中查找函数、类、接口、类型、枚举和导出名等代码符号。' +
    '必须显式传入 limit 来限制返回结果。',
  schema: z.object({
    query: z.string().optional().describe('可选的符号名片段匹配，忽略大小写'),
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().optional().describe('可选的文件或目录路径，相对于工作区根目录'),
    limit: requiredResultLimit(200, '最多返回多少个符号'),
    exportedOnly: z.boolean().optional().describe('是否只返回导出的符号'),
    kinds: z.array(z.enum(['class', 'enum', 'export', 'function', 'interface', 'type', 'variable'])).max(10).optional().describe('可选的符号类型过滤'),
    extensions: z.array(z.string().min(1)).max(20).optional().describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, cwd, path, limit, exportedOnly, kinds, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const symbols = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findSymbols({
        query,
        path,
        limit,
        exportedOnly,
        kinds,
        extensions,
      })
    )
    const { results, truncated } = codingToolHelper.splitResults(
      symbols,
      12,
      (symbol) => ({
        path: symbol.path,
        name: symbol.name,
        kind: symbol.kind,
        line: symbol.line,
        exported: symbol.exported,
      }),
    )
    return {
      count: symbols.length,
      truncated,
      symbols: results,
    }
  },
}

const listExports: VelaTool<{
  cwd?: string
  path?: string
  limit: number
  kinds?: Array<'class' | 'enum' | 'export' | 'function' | 'interface' | 'type' | 'variable'>
  extensions?: string[]
}> = {
  description:
    '列出源码文件中的导出符号。' +
    '在编辑前用它检查模块或包的对外接口。' +
    '必须显式传入 limit 来限制返回结果。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().optional().describe('可选的文件或目录路径，相对于工作区根目录'),
    limit: requiredResultLimit(200, '最多返回多少个导出符号'),
    kinds: z.array(z.enum(['class', 'enum', 'export', 'function', 'interface', 'type', 'variable'])).max(10).optional().describe('可选的符号类型过滤'),
    extensions: z.array(z.string().min(1)).max(20).optional().describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, path, limit, kinds, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const symbols = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.listExports({ path, limit, kinds, extensions }),
    )
    const { results, truncated } = codingToolHelper.splitResults(
      symbols,
      12,
      (symbol) => ({
        path: symbol.path,
        name: symbol.name,
        kind: symbol.kind,
        line: symbol.line,
      }),
    )
    return {
      count: symbols.length,
      truncated,
      symbols: results,
    }
  },
}

const findImports: VelaTool<{
  cwd?: string
  path: string
  includeExternal?: boolean
}> = {
  description:
    '列出某个源码文件使用的 import 和 re-export 依赖。' +
    '在编辑前用它理解模块依赖关系。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('源码文件路径，相对于工作区根目录'),
    includeExternal: z.boolean().optional().describe('是否包含包导入，而不只统计相对导入'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, path, includeExternal }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const imports = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.findImports({ path, includeExternal }),
    )
    const { results, truncated } = codingToolHelper.splitResults(
      imports,
      15,
      (entry) => ({
        path: entry.path,
        kind: entry.kind,
        specifier: entry.specifier,
        isRelative: entry.isRelative,
      }),
    )
    return {
      count: imports.length,
      truncated,
      imports: results,
    }
  },
}

const getProjectInfo: VelaTool<{ cwd?: string }> = {
  description:
    '检查当前工作区的通用工程信息。' +
    '会返回根目录、检测到的项目类型与标记文件，并在适用时补充包管理器、包名和脚本。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getProjectInfo())
  },
}

const analyzeChangeImpact: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  maxDepth?: number
}> = {
  description:
    '通过 importer 关系和相关测试文件分析改动文件的可能影响范围。' +
    '在确定验证范围或进行高风险重构前先使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    changedPaths: z.array(z.string().min(1)).max(100).optional().describe('可选的改动文件路径，相对于工作区根目录'),
    maxDepth: z.number().int().positive().max(6).optional().describe('沿 importer 关系向上追踪的最大深度'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, changedPaths, maxDepth }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const analysis = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.analyzeImpact({
        changedPaths: effectiveChangedPaths,
        maxDepth,
      }),
    )
    const { results, truncated } = codingToolHelper.splitResults(
      analysis.importers,
      20,
      (entry) => ({
        targetPath: entry.targetPath,
        importerPath: entry.importerPath,
        depth: entry.depth,
      }),
    )
    return {
      ...analysis,
      importers: results,
      importersTruncated: truncated,
    }
  },
}

const readFile: VelaTool<{
  cwd?: string
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description:
    '从工作区读取文本文件。' +
    '必须显式传入 endLine 或 maxChars 来限制返回范围。',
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
    return runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.readFile(path, startLine, endLine, maxChars),
    )
  },
}

const findImporters: VelaTool<{
  cwd?: string
  targetPath: string
  path?: string
  limit: number
  extensions?: string[]
}> = {
  description:
    '查找哪些源码文件 import 了指定的工作区文件。' +
    '在修改或移动模块前，用它评估影响范围。' +
    '必须显式传入 limit 来限制返回结果。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    targetPath: z.string().min(1).describe('目标文件路径，相对于工作区根目录'),
    path: z.string().optional().describe('可选的目录路径，用于缩小搜索范围'),
    limit: requiredResultLimit(200, '最多返回多少个 importer 匹配'),
    extensions: z.array(z.string().min(1)).max(20).optional().describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, targetPath, path, limit, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const importers = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findImporters({
        targetPath,
        path,
        limit,
        extensions,
      })
    )
    const { results, truncated } = codingToolHelper.splitResults(
      importers,
      15,
      (entry) => ({
        path: entry.path,
        kind: entry.kind,
        line: entry.line,
        specifier: entry.specifier,
      }),
    )
    return {
      count: importers.length,
      truncated,
      importers: results,
    }
  },
}

const suggestVerification: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  goal?: 'quick' | 'standard' | 'thorough'
}> = {
  description:
    '基于项目脚本和改动路径建议一套合适的验证命令。' +
    '如果未提供 changedPaths，这个工具会优先使用当前编码会话里的改动，再回退到 Git 变更文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    changedPaths: z.array(z.string().min(1)).max(100).optional().describe('可选的改动文件路径，相对于工作区根目录'),
    goal: z.enum(['quick', 'standard', 'thorough']).optional().describe('验证计划的强度：快速、标准或彻底'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, changedPaths, goal }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const plan = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.suggestVerification({
        changedPaths: effectiveChangedPaths,
        goal,
      }),
    )
    const { results: suggestions, truncated } = codingToolHelper.limitResults(
      plan.suggestions,
      6,
    )
    return {
      ...plan,
      suggestions,
      suggestionsTruncated: truncated,
    }
  },
}

const runVerificationPlan: VelaTool<{
  cwd?: string
  changedPaths?: string[]
  goal?: 'quick' | 'standard' | 'thorough'
  maxCommands?: number
  stopOnFailure?: boolean
}> = {
  description:
    '基于项目脚本和改动路径执行一套面向项目的验证计划。' +
    '当你希望 Agent 真正执行推荐检查，而不只是给建议时使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    changedPaths: z.array(z.string().min(1)).max(100).optional().describe('可选的改动文件路径，相对于工作区根目录'),
    goal: z.enum(['quick', 'standard', 'thorough']).optional().describe('验证执行的强度：快速、标准或彻底'),
    maxCommands: z.number().int().positive().max(10).optional().describe('最多执行多少条验证命令'),
    stopOnFailure: z.boolean().optional().describe('遇到失败后是否停止后续命令'),
  }),
  permissions: ['fs:read', 'process:exec'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, changedPaths, goal, maxCommands, stopOnFailure }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const effectiveChangedPaths = await codingToolHelper.resolveChangedPaths(ctx, changedPaths, cwd)
    const run = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.runVerificationPlan({
        changedPaths: effectiveChangedPaths,
        goal,
        maxCommands,
        stopOnFailure,
      }),
    )
    const { results: steps, truncated } = codingToolHelper.limitResults(run.steps, 6)
    return {
      ...run,
      steps,
      stepsTruncated: truncated,
    }
  },
}

const readFiles: VelaTool<{
  cwd?: string
  paths: string[]
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description:
    '一次读取多个工作区文本文件。' +
    '当你需要一起理解多个相关文件时使用它；必须显式传入 endLine 或 maxChars 来限制每个文件的返回长度。',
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
    const files = await runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.readFiles(paths, startLine, endLine, maxChars),
    )
    return {
      count: files.length,
      files,
    }
  },
}

const readChangedFiles: VelaTool<{
  cwd?: string
  limit: number
  startLine?: number
  endLine?: number
  maxChars?: number
  includeUntracked?: boolean
}> = {
  description:
    '一次读取当前工作区里 Git 变更的文件。' +
    '在修改后或审查一个已经变脏的工作树时使用它；必须显式传入 limit，以及 endLine 或 maxChars 来限制每个文件的返回长度。',
  schema: z
    .object({
      cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
      limit: requiredResultLimit(50, '最多读取多少个变更文件'),
      startLine: optionalReadStartLine('可选的起始行号，会应用到每个文件'),
      endLine: optionalReadEndLine('可选的结束行号，会应用到每个文件；不传时必须改为传 maxChars'),
      maxChars: optionalReadMaxChars(200000, '可选的最大返回字符数，会应用到每个文件'),
      includeUntracked: z.boolean().optional().describe('结果中是否包含未跟踪文件'),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read', 'process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd, limit, startLine, endLine, maxChars, includeUntracked }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const statusEntries = await runWithDirectory(ctx, cwd, () => ctx.workspace.listChangedFiles())
    const filteredEntries = statusEntries
      .filter((entry) => includeUntracked || !(entry.indexStatus === '?' && entry.workTreeStatus === '?'))
      .slice(0, limit)

    const paths = filteredEntries.map((entry) => entry.path)
    const files = paths.length
      ? await runWithDirectory(
        ctx,
        cwd,
        () => ctx.workspace.readFiles(paths, startLine, endLine, maxChars),
      )
      : []
    const { results, truncated } = codingToolHelper.splitResults(
      files,
      5,
      (file) => ({
        path: file.path,
        startLine: file.startLine,
        endLine: file.endLine,
        totalLines: file.totalLines,
      }),
    )

    return {
      count: files.length,
      truncated,
      files: results,
      entries: filteredEntries,
    }
  },
}

const findReferences: VelaTool<{
  cwd?: string
  symbol: string
  path?: string
  limit: number
  exactWord?: boolean
  extensions?: string[]
}> = {
  description:
    '在源码文件中查找某个符号名的引用。' +
    '在改代码前，用它检查调用点和使用方式。' +
    '必须显式传入 limit 来限制返回结果。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    symbol: z.string().min(1).describe('要搜索的符号名'),
    path: z.string().optional().describe('可选的文件或目录路径，相对于工作区根目录'),
    limit: requiredResultLimit(200, '最多返回多少个匹配'),
    exactWord: z.boolean().optional().describe('是否使用整词匹配，推荐用于标识符'),
    extensions: z.array(z.string().min(1)).max(20).optional().describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, symbol, path, limit, exactWord, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const matches = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findReferences({
        symbol,
        path,
        limit,
        exactWord,
        extensions,
      })
    )
    const { results, truncated } = codingToolHelper.splitResults(
      matches,
      15,
      (match) => ({
        path: match.path,
        line: match.line,
        column: match.column,
      }),
    )
    return {
      count: matches.length,
      truncated,
      matches: results,
    }
  },
}

const searchInFiles: VelaTool<{
  cwd?: string
  query: string
  path?: string
  limit: number
  caseSensitive?: boolean
  regex?: boolean
  extensions?: string[]
  maxResultsPerFile: number
}> = {
  description:
    '在工作区文件中搜索文本，并返回匹配的文件路径、行号和片段。' +
    '必须显式传入 limit 和 maxResultsPerFile 来限制返回结果。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    query: z.string().min(1).describe('要搜索的文本内容'),
    path: z.string().optional().describe('可选的目录或文件路径，相对于工作区根目录'),
    limit: requiredResultLimit(100, '最多返回多少个匹配'),
    caseSensitive: z.boolean().optional().describe('搜索时是否区分大小写'),
    regex: z.boolean().optional().describe('是否把 query 当作正则表达式'),
    extensions: z.array(z.string().min(1)).max(20).optional().describe('可选的文件扩展名，例如 ts、tsx、md'),
    maxResultsPerFile: requiredResultLimit(20, '每个文件最多返回多少个匹配'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, query, path, limit, caseSensitive, regex, extensions, maxResultsPerFile }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const matches = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.searchInFiles({
        query,
        path,
        limit,
        caseSensitive,
        regex,
        extensions,
        maxResultsPerFile,
      })
    )
    const { results, truncated } = codingToolHelper.splitResults(
      matches,
      15,
      (match) => ({
        path: match.path,
        line: match.line,
        column: match.column,
      }),
    )
    return {
      count: matches.length,
      truncated,
      matches: results,
    }
  },
}

const gitStatus: VelaTool<{ cwd?: string }> = {
  description:
    '检查当前工作区的 Git 工作树状态，包括变更文件和分支跟踪信息。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getGitStatus())
  },
}

const listChangedFiles: VelaTool<{ cwd?: string }> = {
  description:
    '列出当前工作区中已跟踪和未跟踪的 Git 变更文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
  }),
  permissions: ['process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const entries = await runWithDirectory(ctx, cwd, () => ctx.workspace.listChangedFiles())
    const { results, truncated } = codingToolHelper.splitResults(
      entries,
      20,
      (entry) => ({
        path: entry.path,
        indexStatus: entry.indexStatus,
        workTreeStatus: entry.workTreeStatus,
      }),
    )
    return {
      count: entries.length,
      truncated,
      entries: results,
    }
  },
}

const gitDiff: VelaTool<{
  cwd?: string
  staged?: boolean
  path?: string
  maxChars?: number
}> = {
  description:
    '显示整个工作区或指定路径的 Git diff。' +
    '如果设置 staged=true，则检查暂存区而不是工作树。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    staged: z.boolean().optional().describe('是否读取暂存区 diff，而不是工作树 diff'),
    path: z.string().optional().describe('可选的文件或目录路径，相对于工作区根目录'),
    maxChars: z.number().int().positive().max(200000).optional().describe('可选的 diff 最大返回字符数'),
  }),
  permissions: ['process:exec'],
  isAvailable: isGitToolAvailable,
  isConcurrencySafe: () => true,
  execute: async ({ cwd, staged, path, maxChars }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.getGitDiff({ staged, path, maxChars }))
  },
}

const writeFile: VelaTool<{
  cwd?: string
  path: string
  content: string
}> = {
  description:
    '在工作区写入文本文件，并在需要时创建父目录。' +
    '当你已经明确完整目标内容时，用它创建新文件或整体替换已有文件。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    content: z.string().describe('要写入的完整文件内容'),
  }),
  permissions: ['fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path, content }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.writeFile(path, content))
  },
}

const deleteFile: VelaTool<{
  cwd?: string
  path: string
}> = {
  description:
    '从工作区删除文件。' +
    '在重构过程中移除废弃文件时使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
  }),
  permissions: ['fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.deleteFile(path))
  },
}

const moveFile: VelaTool<{
  cwd?: string
  fromPath: string
  toPath: string
  overwrite?: boolean
}> = {
  description:
    '在工作区内移动或重命名文件。' +
    '在重构中进行文件改名或路径调整时使用它。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    fromPath: z.string().min(1).describe('当前文件路径，相对于工作区根目录'),
    toPath: z.string().min(1).describe('目标文件路径，相对于工作区根目录'),
    overwrite: z.boolean().optional().describe('目标已存在时是否覆盖'),
  }),
  permissions: ['fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, fromPath, toPath, overwrite }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.moveFile(fromPath, toPath, overwrite),
    )
  },
}

const applyPatch: VelaTool<{
  cwd?: string
  path: string
  operations: Array<{
    search: string
    replace: string
    replaceAll?: boolean
  }>
}> = {
  description:
    '对工作区文件应用一组精确文本修改。' +
    '在读过文件之后，需要做定点代码修改时使用它。' +
    '如果单次匹配不够明确，工具会要求你提供更精确的上下文。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    operations: z.array(z.object({
      search: z.string().min(1).describe('需要精确匹配并替换的现有文本'),
      replace: z.string().describe('替换后的文本'),
      replaceAll: z.boolean().optional().describe('是否替换所有匹配，而不是要求唯一匹配'),
    })).min(1).max(50).describe('按顺序应用的一组补丁操作'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path, operations }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(ctx, cwd, () => ctx.workspace.applyPatch(path, operations))
  },
}

const runCommand: VelaTool<{
  command: string
  cwd?: string
  timeoutMs?: number
  background?: boolean
}> = {
  description:
    '在当前工作区内运行 shell 命令。' +
    '可用于测试、构建、类型检查、仓库检查，以及在需要时启动长期运行的本地服务。',
  schema: z.object({
    command: z.string().min(1).describe('要在工作区内执行的 shell 命令'),
    cwd: z.string().optional().describe('可选的工作目录；支持绝对路径，或相对于当前工作区的路径'),
    timeoutMs: z.number().int().positive().max(600000).optional().describe('可选的超时时间，单位毫秒'),
    background: z.boolean().optional().describe('是否以后台方式启动命令，适合 dev server、watcher 或端口转发'),
  }),
  permissions: ['process:exec'],
  isConcurrencySafe: () => false,
  execute: async ({ command, cwd, timeoutMs, background }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const plan = analyzeCommandExecution(command)
    const shouldRunInBackground = background === true || (background !== false && plan.shouldStartInBackground)

    if (shouldRunInBackground && !ctx.system.canStartBackgroundCommands()) {
      throw new AppError('PERMISSION', '当前未允许模型启动长期运行的命令。')
    }

    if (plan.shouldRequestConfirmation) {
      if (!ctx.execution) {
        throw new AppError('EXECUTION_CONTEXT_MISSING', '当前执行上下文不可用，无法请求命令确认。')
      }

      await ctx.execution.awaitConfirmation(
        buildBackgroundCommandConfirmationMessage(
          command,
          plan,
          '当前工作区',
          shouldRunInBackground
        ),
        ctx.abortSignal,
      )
    }

    const result = await ctx.workspace.runCommand(
      command,
      { cwd, timeoutMs, background: shouldRunInBackground },
      plan.isDangerous
    )
    if (!result.backgroundProcess) {
      return result
    }

    return {
      ...result,
      backgroundProcess: {
        ...result.backgroundProcess,
        ports: plan.ports,
        reason: plan.reason,
        autoStarted: plan.shouldStartInBackground && background !== true,
      },
    }
  },
}

const replaceInFile: VelaTool<{
  cwd?: string
  path: string
  search: string
  replace: string
  replaceAll?: boolean
}> = {
  description:
    '在工作区文件中替换精确文本。' +
    '在你已经读过文件并确认当前文本内容后，用它做定点修改。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    search: z.string().min(1).describe('需要精确查找的文本'),
    replace: z.string().describe('替换后的文本'),
    replaceAll: z.boolean().optional().describe('是否替换所有匹配，而不是只替换第一个'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ cwd, path, search, replace, replaceAll }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return runWithDirectory(
      ctx,
      cwd,
      () => ctx.workspace.replaceInFile(path, search, replace, replaceAll ?? false),
    )
  },
}

export const workspaceInspectTools = {
  list_files: listFiles,
  find_files: findFiles,
  find_symbols: findSymbols,
  list_exports: listExports,
  find_imports: findImports,
  get_project_info: getProjectInfo,
  analyze_change_impact: analyzeChangeImpact,
  read_file: readFile,
  suggest_verification: suggestVerification,
  read_files: readFiles,
  read_changed_files: readChangedFiles,
  find_references: findReferences,
  find_importers: findImporters,
  search_in_files: searchInFiles,
  git_status: gitStatus,
  list_changed_files: listChangedFiles,
  git_diff: gitDiff,
}

export const workspaceEditTools = {
  write_file: writeFile,
  delete_file: deleteFile,
  move_file: moveFile,
  apply_patch: applyPatch,
  replace_in_file: replaceInFile,
}

export const workspaceExecuteTools = {
  run_command: runCommand,
  run_verification_plan: runVerificationPlan,
}
