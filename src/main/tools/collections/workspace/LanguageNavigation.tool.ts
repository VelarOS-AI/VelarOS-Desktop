import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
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
import { DefaultLimit, DefaultMaxDepth, analyzeImpactWithService, builtinLanguageToolsPlugin, extensionsSchema, languageSchema, limitSchema, maxDepthSchema, mergeTruncated, normalizeExtension, normalizePath, pathExtension, selectLanguageServices, serviceMatchesExtensions, summarizeServices } from './LanguageNavigation'

const findSymbols: VelaTool<
  FindSymbolsInput & {
    language?: string
    cwd?: string
  }
> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description: '通过语言服务查找代码符号定义。',
    suitable: ['需要按名称、容器或路径片段定位函数、类、接口等符号。'],
    forbidden: ['不要用它读取完整文件内容。'],
    usage: ['可传 query、path、kinds、extensions、language。'],
    examples: ['查找函数：find_symbols({ query: "buildPlan", kinds: ["function"] })。'],
    notes: ['当前内置 JS/TS 与 Python 语言服务。'],
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    query: z.string().optional().describe(
      parameterDescription({
        description: '符号名、容器名或路径片段。',
        notes: ['省略时列出范围内符号。'],
      })
    ),
    path: z.string().optional().describe(
      parameterDescription({
        description: '扫描目录或文件路径。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
    limit: limitSchema,
    exportedOnly: z
      .boolean()
      .optional()
      .default(false)
      .describe(
        parameterDescription({
          description: '是否只返回公开符号。',
          notes: ['公开性由对应语言服务判断。'],
        })
      ),
    kinds: z
      .array(z.string().min(1))
      .max(12)
      .optional()
      .describe(
        parameterDescription({
          description: '限定符号类型。',
          usage: ['例如 function、class、interface。'],
        })
      ),
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    exact: z.boolean().optional().default(false).describe(
      parameterDescription({
        description: 'query 是否按完整符号名匹配。',
      })
    ),
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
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
    description: '列出文件或目录的公开符号。',
    suitable: ['需要查看模块对外导出的函数、类型或变量。'],
    forbidden: ['不要用它判断运行时动态导出。'],
    usage: ['可传 path、query、includeReExports、language。'],
    examples: ['列出导出：list_exports({ path: "src/index.ts" })。'],
    notes: ['JS/TS 使用 export 语义；Python 使用 __all__ 或公开顶层符号。'],
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    path: z.string().optional().describe(
      parameterDescription({
        description: '文件或目录路径。',
        notes: ['省略时扫描整个工作区。'],
      })
    ),
    query: z.string().optional().describe(
      parameterDescription({
        description: '导出名过滤条件。',
      })
    ),
    limit: limitSchema,
    includeReExports: z.boolean().optional().default(true).describe(
      parameterDescription({
        description: '是否包含 re-export。',
        notes: ['默认 true。'],
      })
    ),
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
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
    description: '查看代码里的导入依赖声明。',
    suitable: ['需要枚举 import、require、from-import 或 re-export。'],
    forbidden: ['不要用它分析运行时动态加载。'],
    usage: ['可传 path、specifier、kind、includeExternal。'],
    examples: ['查 React 导入：find_imports({ specifier: "react" })。'],
    notes: ['结果来自已激活语言服务。'],
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    path: z.string().optional().describe(
      parameterDescription({
        description: '文件或目录路径。',
        notes: ['省略时扫描整个工作区。'],
      })
    ),
    specifier: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '导入 specifier 精确过滤。',
          usage: ['例如 react、./Button 或 package.module。'],
        })
      ),
    kind: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '导入类型过滤。',
          usage: ['例如 import、from-import、require、export-from。'],
        })
      ),
    includeExternal: z
      .boolean()
      .optional()
      .default(true)
      .describe(
        parameterDescription({
          description: '是否包含第三方包或绝对模块导入。',
          notes: ['默认 true。'],
        })
      ),
    limit: limitSchema,
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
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
    description: '查找符号引用位置。',
    suitable: ['改名前需要评估某个符号的影响面。'],
    forbidden: ['不要把文本同名命中都当作语义引用。'],
    usage: ['传 symbol；可传 path、exactWord、extensions、language。'],
    examples: ['查引用：find_references({ symbol: "UserService", exactWord: true })。'],
    notes: ['默认按语言标识符边界搜索。'],
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    symbol: z.string().min(1).describe(
      parameterDescription({
        description: '要查找引用的符号名。',
      })
    ),
    path: z.string().optional().describe(
      parameterDescription({
        description: '扫描目录。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
    limit: limitSchema,
    exactWord: z.boolean().optional().default(true).describe(
      parameterDescription({
        description: '是否按完整标识符边界匹配。',
        notes: ['默认 true。'],
      })
    ),
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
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
    description: '查找导入目标模块的文件。',
    suitable: ['需要知道哪些文件依赖某个模块路径或导入字符串。'],
    forbidden: ['不要在 targetPath 和 specifier 都缺失时调用。'],
    usage: ['传 targetPath 或 specifier；可传 path、includeReExports、language。'],
    examples: ['查导入方：find_importers({ targetPath: "src/Button.tsx" })。'],
    notes: ['可按目标路径解析，也可按 specifier 精确匹配。'],
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    targetPath: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '目标模块文件路径。',
          usage: ['例如 src/Button.tsx 或 app/service.py。'],
        })
      ),
    specifier: z.string().optional().describe(
      parameterDescription({
        description: '导入字符串。',
        usage: ['例如 react、./Button、package.module。'],
      })
    ),
    path: z.string().optional().describe(
      parameterDescription({
        description: '扫描目录。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
    includeReExports: z
      .boolean()
      .optional()
      .default(true)
      .describe(
        parameterDescription({
          description: '是否把 re-export 也视为依赖方。',
          notes: ['默认 true。'],
        })
      ),
    limit: limitSchema,
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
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
    description: '一次性分析符号影响面。',
    suitable: ['需要同时查看定义、引用、导入方和相关测试路径。'],
    forbidden: ['不要用它替代最终测试验证。'],
    usage: ['传 symbol；按需传 path、declarationPath、kinds、language。'],
    examples: ['分析影响：analyze_symbol_impact({ symbol: "UserService", limit: 100 })。'],
    notes: ['当前内置 JS/TS 与 Python。'],
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    symbol: z.string().min(1).describe(
      parameterDescription({
        description: '要分析影响面的符号名。',
      })
    ),
    path: z.string().optional().describe(
      parameterDescription({
        description: '扫描目录。',
        usage: ['传相对工作区根目录的路径。'],
      })
    ),
    declarationPath: z
      .string()
      .optional()
      .describe(
        parameterDescription({
          description: '已知声明文件路径。',
          notes: ['提供后会直接查找它的 importer。'],
        })
      ),
    kinds: z
      .array(z.string().min(1))
      .max(12)
      .optional()
      .describe(
        parameterDescription({
          description: '限定定义类型。',
          usage: ['例如 function 或 class。'],
        })
      ),
    limit: limitSchema,
    extensions: extensionsSchema,
    maxDepth: maxDepthSchema,
    cwd: z.string().optional().describe(
      parameterDescription({
        description: '项目目录。',
        usage: ['可传绝对路径，或相对当前工作区的路径。'],
      })
    ),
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

const codingLanguageNavigationTools = {
  analyze_symbol_impact: analyzeSymbolImpact,
  find_importers: findImporters,
  find_imports: findImports,
  find_references: findReferences,
  find_symbols: findSymbols,
  list_exports: listExports,
}
export { codingLanguageNavigationTools }
