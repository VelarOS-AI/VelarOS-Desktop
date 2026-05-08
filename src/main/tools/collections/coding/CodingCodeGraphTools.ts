import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { codingToolHelper } from '../utils/CodingToolHelper'
import { requiredResultLimit } from '../../utils/ToolInputBoundHelper'
import { runWithDirectory } from './CodingToolHelpers'

/** workspace 符号索引支持的符号类型。 */
const codeSymbolKindSchema = z.enum([
  'class',
  'enum',
  'export',
  'function',
  'interface',
  'type',
  'variable',
])

/** 在源码中查找函数、类、类型等符号。 */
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
    kinds: z.array(codeSymbolKindSchema).max(10).optional().describe('可选的符号类型过滤'),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, cwd, path, limit, exportedOnly, kinds, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // findSymbols 走工作区索引/扫描，按 cwd 视角限定项目目录。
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
    // 只返回模型最常用的定位字段；完整符号对象留在 workspace 层。
    const { results, truncated } = codingToolHelper.splitResults(symbols, 12, (symbol) => ({
      path: symbol.path,
      name: symbol.name,
      kind: symbol.kind,
      line: symbol.line,
      exported: symbol.exported,
    }))
    return {
      count: symbols.length,
      truncated,
      symbols: results,
    }
  },
}

/** 列出导出符号，用于理解模块对外接口。 */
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
    kinds: z.array(codeSymbolKindSchema).max(10).optional().describe('可选的符号类型过滤'),
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, path, limit, kinds, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // listExports 是 findSymbols(exportedOnly=true) 的语义化入口。
    const symbols = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.listExports({ path, limit, kinds, extensions })
    )
    const { results, truncated } = codingToolHelper.splitResults(symbols, 12, (symbol) => ({
      path: symbol.path,
      name: symbol.name,
      kind: symbol.kind,
      line: symbol.line,
    }))
    return {
      count: symbols.length,
      truncated,
      symbols: results,
    }
  },
}

/** 列出某个文件的 import/re-export 依赖。 */
const findImports: VelaTool<{
  cwd?: string
  path: string
  includeExternal?: boolean
}> = {
  description:
    '列出某个源码文件使用的 import 和 re-export 依赖。' + '在编辑前用它理解模块依赖关系。',
  schema: z.object({
    cwd: z.string().optional().describe('可选的项目目录；支持绝对路径，或相对于当前工作区的路径'),
    path: z.string().min(1).describe('源码文件路径，相对于工作区根目录'),
    includeExternal: z.boolean().optional().describe('是否包含包导入，而不只统计相对导入'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, path, includeExternal }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // includeExternal=false 时主要用于分析本仓库相对依赖。
    const imports = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findImports({ path, includeExternal })
    )
    const { results, truncated } = codingToolHelper.splitResults(imports, 15, (entry) => ({
      path: entry.path,
      kind: entry.kind,
      specifier: entry.specifier,
      isRelative: entry.isRelative,
    }))
    return {
      count: imports.length,
      truncated,
      imports: results,
    }
  },
}

/** 查找哪些文件导入了目标文件。 */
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
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, targetPath, path, limit, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 移动/删除模块前可用 importer 列表评估改动面。
    const importers = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findImporters({
        targetPath,
        path,
        limit,
        extensions,
      })
    )
    const { results, truncated } = codingToolHelper.splitResults(importers, 15, (entry) => ({
      path: entry.path,
      kind: entry.kind,
      line: entry.line,
      specifier: entry.specifier,
    }))
    return {
      count: importers.length,
      truncated,
      importers: results,
    }
  },
}

/** 按符号名查找引用位置。 */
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
    extensions: z
      .array(z.string().min(1))
      .max(20)
      .optional()
      .describe('可选的文件扩展名，例如 ts、tsx、js'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ cwd, symbol, path, limit, exactWord, extensions }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // exactWord 推荐用于标识符，避免普通子串产生大量误命中。
    const matches = await runWithDirectory(ctx, cwd, () =>
      ctx.workspace.findReferences({
        symbol,
        path,
        limit,
        exactWord,
        extensions,
      })
    )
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

/** 代码图谱类工具出口。 */
const codingCodeGraphTools = {
  find_symbols: findSymbols,
  list_exports: listExports,
  find_imports: findImports,
  find_references: findReferences,
  find_importers: findImporters,
}

export { codingCodeGraphTools }
