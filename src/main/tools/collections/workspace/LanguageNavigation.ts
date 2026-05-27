import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { runWithDirectory } from './Helpers'
import { jsTsLanguageService } from './JsTsNavigation'
import {
  type FindImportersInput,
  type FindImportsInput,
  type FindReferencesInput,
  type FindSymbolsInput,
  type LanguageExportRecord,
  type LanguageImportRecord,
  type LanguageNavigationService,
  type LanguageReferenceRecord,
  languageServiceRegistry,
  type LanguageSymbolRecord,
  type LanguageToolsPlugin,
  type ListExportsInput,
} from './LanguageService'
import { pythonLanguageService } from './PythonNavigation'
import type { VelaTool } from './Types'

const DefaultLimit = 100
const DefaultMaxDepth = 12

const builtinLanguageToolsPlugin: LanguageToolsPlugin = {
  id: 'builtin-language-services',
  label: 'Built-in language services',
  services: [jsTsLanguageService, pythonLanguageService],
}

languageServiceRegistry.install(builtinLanguageToolsPlugin)

const extensionsSchema = z
  .array(z.string().min(1))
  .max(16)
  .optional()
  .describe('可选扩展名过滤；省略时由已激活语言服务决定')

const languageSchema = z
  .string()
  .optional()
  .describe('可选语言服务 id；当前内置自动激活 jsts 和 python')
const limitSchema = z.number().int().positive().max(1000).optional().default(DefaultLimit)
const maxDepthSchema = z.number().int().nonnegative().max(32).optional().default(DefaultMaxDepth)

function normalizePath(input: string): string {
  return input.replace(/\\/g, '/').replace(/^\.\//, '')
}

function normalizeExtension(input: string): string {
  return input.trim().replace(/^\./, '').toLowerCase()
}

function pathExtension(input: string): string {
  const normalized = normalizePath(input)
  const match = normalized.match(/\.([^.\\/]+)$/)
  return match?.[1]?.toLowerCase() ?? ''
}

function serviceMatchesExtensions(
  service: LanguageNavigationService,
  extensions?: string[]
): boolean {
  if (!extensions || extensions.isEmpty) return true
  const requested = new Set(extensions.map(normalizeExtension))
  return service.extensions.some((extension) => requested.has(normalizeExtension(extension)))
}

function selectLanguageServices(input: {
  language?: string
  path?: string
  targetPath?: string
  extensions?: string[]
}): LanguageNavigationService[] {
  const services = languageServiceRegistry.listServices()
  if (input.language) {
    const service = languageServiceRegistry.getService(input.language)
    return service ? [service] : []
  }

  const concretePath = input.targetPath ?? input.path
  const extension = concretePath ? pathExtension(concretePath) : ''
  if (extension) {
    const matched = services.filter((service) =>
      service.extensions.map(normalizeExtension).includes(extension)
    )
    if (!matched.isEmpty) return matched
  }

  return services.filter((service) => serviceMatchesExtensions(service, input.extensions))
}

function summarizeServices(
  services: LanguageNavigationService[]
): Array<{ id: string; label: string }> {
  return services.map((service) => ({ id: service.id, label: service.label }))
}

function mergeTruncated(
  results: Array<{ truncated?: boolean; fileListTruncated?: boolean }>
): boolean {
  return results.some((result) => result.truncated || result.fileListTruncated)
}

async function analyzeImpactWithService(
  service: LanguageNavigationService,
  input: {
    symbol: string
    path?: string
    declarationPath?: string
    kinds?: string[]
    limit?: number
    extensions?: string[]
    maxDepth?: number
  },
  ctx: Parameters<VelaTool<Record<string, never>>['execute']>[1]
): Promise<{
  language: string
  definitions: LanguageSymbolRecord[]
  definitionCount: number
  references: LanguageReferenceRecord[]
  referenceCount: number
  importers: LanguageImportRecord[]
  importerCount: number
  relatedTestPaths: string[]
  truncated: boolean
}> {
  const limit = input.limit ?? DefaultLimit
  const definitions = await service.findSymbols(ctx, {
    query: input.symbol,
    path: input.declarationPath ?? input.path,
    kinds: input.kinds,
    extensions: input.extensions,
    maxDepth: input.maxDepth,
    exportedOnly: false,
    exact: true,
    limit,
  })
  const references = await service.findReferences(ctx, {
    symbol: input.symbol,
    path: input.path,
    extensions: input.extensions,
    exactWord: true,
    limit,
  })
  const targetPaths = [
    ...new Set(
      [input.declarationPath, ...definitions.symbols.map((symbol) => symbol.path)].filter(
        Boolean
      ) as string[]
    ),
  ]
  const importerRecords: LanguageImportRecord[] = []
  for (const targetPath of targetPaths.slice(0, 10)) {
    const importers = await service.findImporters(ctx, {
      targetPath,
      path: input.path,
      includeReExports: true,
      extensions: input.extensions,
      maxDepth: input.maxDepth,
      limit,
    })
    importerRecords.push(...importers.importers)
  }
  const seenImporters = new Set<string>()
  const importers = importerRecords.filter((record) => {
    const key = `${record.language}:${record.path}:${record.line}:${record.specifier}`
    if (seenImporters.has(key)) return false
    seenImporters.add(key)
    return true
  })
  const relatedTestPaths = [
    ...new Set(
      [
        ...references.references.map((reference) => reference.path),
        ...importers.map((record) => record.path),
      ].filter(
        (path) =>
          /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path) ||
          /\.(?:test|spec)\.py$/i.test(path) ||
          /(?:^|\/)__tests__\//.test(path) ||
          /(?:^|\/)tests?\//.test(path)
      )
    ),
  ].slice(0, 50)

  return {
    language: service.id,
    definitions: definitions.symbols,
    definitionCount: definitions.symbolCount,
    references: references.references,
    referenceCount: references.referenceCount,
    importers: importers.slice(0, limit),
    importerCount: importers.length,
    relatedTestPaths,
    truncated:
      definitions.truncated ||
      references.truncated ||
      definitions.fileListTruncated ||
      importers.length > limit,
  }
}

const findSymbols: VelaTool<
  FindSymbolsInput & {
    language?: string
    cwd?: string
  }
> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '通过已激活语言服务查找代码符号定义。当前内置自动激活 JS/TS 与 Python；可传 language 限定服务。',
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    query: z.string().optional().describe('符号名、容器名或路径片段；省略时列出范围内符号'),
    path: z.string().optional().describe('可选扫描目录或文件路径，相对于工作区根目录'),
    limit: limitSchema,
    exportedOnly: z
      .boolean()
      .optional()
      .default(false)
      .describe('只返回语言服务认为对外公开的符号'),
    kinds: z
      .array(z.string().min(1))
      .max(12)
      .optional()
      .describe('限定符号类型，如 function/class/interface'),
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    exact: z.boolean().optional().default(false).describe('query 是否按完整符号名匹配'),
    cwd: z.string().optional().describe('可选的项目目录'),
  }),
  execute: async (input, ctx) =>
    runWithDirectory(ctx, input.cwd, async () => {
      const services = selectLanguageServices(input)
      const results = await Promise.all(services.map((service) => service.findSymbols(ctx, input)))
      const symbols = results.flatMap((result) => result.symbols)
      symbols.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
      return {
        services: summarizeServices(services),
        symbols: symbols.slice(0, input.limit ?? DefaultLimit),
        symbolCount: results.reduce((sum, result) => sum + result.symbolCount, 0),
        scannedFiles: results.reduce((sum, result) => sum + result.scannedFiles, 0),
        scannedSymbols: results.reduce((sum, result) => sum + result.scannedSymbols, 0),
        truncated: symbols.length > (input.limit ?? DefaultLimit) || mergeTruncated(results),
      }
    }),
}

const listExports: VelaTool<
  ListExportsInput & {
    language?: string
    cwd?: string
  }
> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '通过已激活语言服务列出文件或目录的公开符号。JS/TS 使用 export 语义；Python 使用 __all__ 或公开顶层符号。',
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    path: z.string().optional().describe('文件或目录路径；省略时扫描整个工作区'),
    query: z.string().optional().describe('按导出名过滤'),
    limit: limitSchema,
    includeReExports: z.boolean().optional().default(true).describe('是否包含 re-export'),
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe('可选的项目目录'),
  }),
  execute: async (input, ctx) =>
    runWithDirectory(ctx, input.cwd, async () => {
      const services = selectLanguageServices(input)
      const results = await Promise.all(services.map((service) => service.listExports(ctx, input)))
      const exports: LanguageExportRecord[] = results.flatMap((result) => result.exports)
      exports.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
      return {
        services: summarizeServices(services),
        exports: exports.slice(0, input.limit ?? DefaultLimit),
        exportCount: results.reduce((sum, result) => sum + result.exportCount, 0),
        scannedFiles: results.reduce((sum, result) => sum + result.scannedFiles, 0),
        truncated: exports.length > (input.limit ?? DefaultLimit) || mergeTruncated(results),
      }
    }),
}

const findImports: VelaTool<
  FindImportsInput & {
    language?: string
    cwd?: string
  }
> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '通过已激活语言服务查看 import / require / from-import / re-export 等依赖声明。',
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    path: z.string().optional().describe('文件或目录路径；省略时扫描整个工作区'),
    specifier: z
      .string()
      .optional()
      .describe('按导入 specifier 精确过滤，如 react、./Button 或 package.module'),
    kind: z
      .string()
      .optional()
      .describe('可选导入类型过滤，如 import、from-import、require、export-from'),
    includeExternal: z
      .boolean()
      .optional()
      .default(true)
      .describe('是否包含第三方包或绝对模块导入'),
    limit: limitSchema,
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe('可选的项目目录'),
  }),
  execute: async (input, ctx) =>
    runWithDirectory(ctx, input.cwd, async () => {
      const services = selectLanguageServices(input)
      const results = await Promise.all(services.map((service) => service.findImports(ctx, input)))
      const imports = results.flatMap((result) => result.imports)
      imports.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
      return {
        services: summarizeServices(services),
        imports: imports.slice(0, input.limit ?? DefaultLimit),
        importCount: results.reduce((sum, result) => sum + result.importCount, 0),
        scannedFiles: results.reduce((sum, result) => sum + result.scannedFiles, 0),
        truncated: imports.length > (input.limit ?? DefaultLimit) || mergeTruncated(results),
      }
    }),
}

const findReferences: VelaTool<
  FindReferencesInput & {
    language?: string
    cwd?: string
  }
> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '通过已激活语言服务查找符号引用位置。默认按语言标识符边界搜索，适合改名前评估影响面。',
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    symbol: z.string().min(1).describe('要查找的符号名'),
    path: z.string().optional().describe('可选扫描目录，相对于工作区根目录'),
    limit: limitSchema,
    exactWord: z.boolean().optional().default(true).describe('是否按完整标识符边界匹配'),
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe('可选的项目目录'),
  }),
  execute: async (input, ctx) =>
    runWithDirectory(ctx, input.cwd, async () => {
      const services = selectLanguageServices(input)
      const results = await Promise.all(
        services.map((service) => service.findReferences(ctx, input))
      )
      const references = results.flatMap((result) => result.references)
      references.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
      return {
        services: summarizeServices(services),
        references: references.slice(0, input.limit ?? DefaultLimit),
        referenceCount: results.reduce((sum, result) => sum + result.referenceCount, 0),
        scannedFiles: results.reduce((sum, result) => sum + result.scannedFiles, 0),
        truncated: references.length > (input.limit ?? DefaultLimit) || mergeTruncated(results),
      }
    }),
}

const findImporters: VelaTool<
  FindImportersInput & {
    language?: string
    cwd?: string
  }
> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '通过已激活语言服务查找哪些文件导入了目标模块。可按 targetPath 解析，也可按 specifier 精确匹配。',
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    targetPath: z
      .string()
      .optional()
      .describe('目标模块文件路径，如 src/Button.tsx 或 app/service.py'),
    specifier: z.string().optional().describe('导入字符串，如 react、./Button、package.module'),
    path: z.string().optional().describe('可选扫描目录，相对于工作区根目录'),
    includeReExports: z
      .boolean()
      .optional()
      .default(true)
      .describe('是否把 re-export 也视为依赖方'),
    limit: limitSchema,
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe('可选的项目目录'),
  }),
  execute: async (input, ctx) => {
    if (!input.targetPath && !input.specifier) {
      return { error: 'targetPath 和 specifier 至少需要提供一个。' }
    }
    return runWithDirectory(ctx, input.cwd, async () => {
      const services = selectLanguageServices(input)
      const results = await Promise.all(
        services.map((service) => service.findImporters(ctx, input))
      )
      const importers = results.flatMap((result) => result.importers)
      importers.sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line)
      return {
        services: summarizeServices(services),
        importers: importers.slice(0, input.limit ?? DefaultLimit),
        importerCount: results.reduce((sum, result) => sum + result.importerCount, 0),
        scannedFiles: results.reduce((sum, result) => sum + result.scannedFiles, 0),
        truncated: importers.length > (input.limit ?? DefaultLimit) || mergeTruncated(results),
      }
    })
  },
}

const analyzeSymbolImpact: VelaTool<{
  symbol: string
  path?: string
  declarationPath?: string
  kinds?: string[]
  limit?: number
  extensions?: string[]
  maxDepth?: number
  language?: string
  cwd?: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '通过已激活语言服务一次性分析符号定义、引用、导入方和相关测试路径。当前内置 JS/TS 与 Python。',
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    symbol: z.string().min(1).describe('要分析的符号名'),
    path: z.string().optional().describe('可选扫描目录，相对于工作区根目录'),
    declarationPath: z
      .string()
      .optional()
      .describe('已知声明文件路径；提供后会直接查找它的 importer'),
    kinds: z
      .array(z.string().min(1))
      .max(12)
      .optional()
      .describe('限定定义类型，如 function/class'),
    limit: limitSchema,
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe('可选的项目目录'),
  }),
  execute: async (input, ctx) =>
    runWithDirectory(ctx, input.cwd, async () => {
      const services = selectLanguageServices(input)
      const impacts = await Promise.all(
        services.map((service) => analyzeImpactWithService(service, input, ctx))
      )
      return {
        services: summarizeServices(services),
        symbol: input.symbol,
        languages: impacts,
        definitions: impacts.flatMap((impact) => impact.definitions),
        definitionCount: impacts.reduce((sum, impact) => sum + impact.definitionCount, 0),
        references: impacts
          .flatMap((impact) => impact.references)
          .slice(0, input.limit ?? DefaultLimit),
        referenceCount: impacts.reduce((sum, impact) => sum + impact.referenceCount, 0),
        importers: impacts
          .flatMap((impact) => impact.importers)
          .slice(0, input.limit ?? DefaultLimit),
        importerCount: impacts.reduce((sum, impact) => sum + impact.importerCount, 0),
        relatedTestPaths: [...new Set(impacts.flatMap((impact) => impact.relatedTestPaths))],
        truncated: impacts.some((impact) => impact.truncated),
      }
    }),
}

export const codingLanguageNavigationTools = {
  analyze_symbol_impact: analyzeSymbolImpact,
  find_importers: findImporters,
  find_imports: findImports,
  find_references: findReferences,
  find_symbols: findSymbols,
  list_exports: listExports,
}
