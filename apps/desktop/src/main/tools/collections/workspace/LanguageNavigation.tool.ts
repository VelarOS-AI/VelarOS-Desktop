import { isFunction } from '@velaros-ai/core'
import { runWithDirectory } from '@velaros-ai/workspace-agent-tools'
import { defineWorkspaceVelaTool } from '@velaros-ai/workspace-agent-tools'
import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
} from '../../ToolDescription'

import { analyzeImpactWithService, DefaultLimit, extensionsSchema, languageSchema, limitSchema, maxDepthSchema, mergeTruncated, selectLanguageServices, summarizeServices } from './LanguageNavigation'
import {
  type FindImportersInput,
  type FindImportsInput,
  type FindReferencesInput,
  type FindSymbolsInput,
  type LanguageDiagnosticRecord,
  type LanguageDiagnosticsInput,
  type LanguageExportRecord,
  type ListExportsInput,
} from './LanguageService'

const findSymbols = defineWorkspaceVelaTool<FindSymbolsInput & {
    language?: string
    cwd?: string
  }>({
  name: 'find_symbols',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '通过语言服务查找代码符号定义。',
  suitable: ['需要按名称、容器或路径片段定位函数、类、接口等符号。'],
  forbidden: ['不要用它读取完整文件内容。'],
  usage: ['可传 query、path、kinds、extensions、language。'],
  examples: [{ query: "buildPlan", kinds: ["function"] }],
  notes: ['当前内置 JS/TS 与 Python 语言服务；需要 CodeGraph 索引关系图或 nodeId 时改用 code_graph action=search_symbols。'],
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
})

const listExports = defineWorkspaceVelaTool<ListExportsInput & {
    language?: string
    cwd?: string
  }>({
  name: 'list_exports',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '列出文件或目录的公开符号。',
  suitable: ['需要查看模块对外导出的函数、类型或变量。'],
  forbidden: ['不要用它判断运行时动态导出。'],
  usage: ['可传 path、query、includeReExports、language。'],
  examples: [{ path: "src/index.ts" }],
  notes: ['JS/TS 使用 export 语义；Python 使用 __all__ 或公开顶层符号。'],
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
})

const findImports = defineWorkspaceVelaTool<FindImportsInput & {
    language?: string
    cwd?: string
  }>({
  name: 'find_imports',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查看代码里的导入依赖声明。',
  suitable: ['需要枚举 import、require、from-import 或 re-export。'],
  forbidden: ['不要用它分析运行时动态加载。'],
  usage: ['可传 path、specifier、kind、includeExternal。'],
  examples: [{ specifier: "react" }],
  notes: ['结果来自已激活语言服务。'],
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
})

const findReferences = defineWorkspaceVelaTool<FindReferencesInput & {
    language?: string
    cwd?: string
  }>({
  name: 'find_references',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查找符号引用位置。',
  suitable: ['改名前需要评估某个符号的影响面。'],
  forbidden: ['不要把文本同名命中都当作语义引用。'],
  usage: ['传 symbol；可传 path、exactWord、extensions、language。'],
  examples: [{ symbol: "UserService", exactWord: true }],
  notes: ['默认按语言标识符边界搜索。'],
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
})

const findImporters = defineWorkspaceVelaTool<FindImportersInput & {
    language?: string
    cwd?: string
  }>({
  name: 'find_importers',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '查找导入目标模块的文件。',
  suitable: ['需要知道哪些文件依赖某个模块路径或导入字符串。'],
  forbidden: ['不要在 targetPath 和 specifier 都缺失时调用。'],
  usage: ['传 targetPath 或 specifier；可传 path、includeReExports、language。'],
  examples: [{ targetPath: "src/Button.tsx" }],
  notes: ['可按目标路径解析，也可按 specifier 精确匹配。'],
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
    if (!input.targetPath && !input.specifier) return { error: 'targetPath 和 specifier 至少需要提供一个。' }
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
})

const analyzeSymbolImpact = defineWorkspaceVelaTool<{
  symbol: string
  path?: string
  declarationPath?: string
  kinds?: string[]
  limit?: number
  extensions?: string[]
  maxDepth?: number
  language?: string
  cwd?: string
}>({
  name: 'analyze_symbol_impact',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '一次性分析符号影响面。',
  suitable: ['需要同时查看定义、引用、导入方和相关测试路径。'],
  forbidden: ['不要用它替代最终测试验证。'],
  usage: ['传 symbol；按需传 path、declarationPath、kinds、language。'],
  examples: [{ symbol: "UserService", limit: 100 }],
  notes: ['当前内置 JS/TS 与 Python；已知 CodeGraph nodeId 且需要关系图聚合计数时改用 code_graph action=impact。'],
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
})

const languageDiagnostics = defineWorkspaceVelaTool<LanguageDiagnosticsInput & {
    language?: string
    cwd?: string
  }>({
  name: 'language_diagnostics',
  role: 'inspect',
  category: 'workspace-inspect',
  summary: '读取语言服务对单个文件的错误和警告诊断。',
  suitable: ['改完 JS/TS 文件后需要快速查看类型、语法或建议诊断。'],
  forbidden: ['不要把它当作完整测试或构建；最终验证仍应运行项目命令。'],
  usage: ['传 path；可选 language、limit。'],
  examples: [{ path: "src/App.tsx", limit: 50 }],
  notes: ['当前内置 JS/TS 诊断；其他语言会列在 unsupportedServices。'],
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  schema: z.object({
    language: languageSchema,
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要诊断的文件路径。',
        usage: ['传相对工作区根目录的路径。'],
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
      const supportedServices = services.filter((service) => isFunction(service.getDiagnostics))
      const unsupportedServices = services
        .filter((service) => !isFunction(service.getDiagnostics))
        .map((service) => ({ id: service.id, label: service.label }))
      const results = await Promise.all(
        supportedServices.map((service) => service.getDiagnostics!(ctx, input))
      )
      const diagnostics: LanguageDiagnosticRecord[] = results.flatMap(
        (result) => result.diagnostics
      )
      diagnostics.sort((left, right) => left.path.localeCompare(right.path) || left.line - right.line)

      return {
        services: summarizeServices(supportedServices),
        unsupportedServices,
        diagnostics: diagnostics.slice(0, input.limit ?? DefaultLimit),
        diagnosticCount: results.reduce((sum, result) => sum + result.diagnosticCount, 0),
        scannedFiles: results.reduce((sum, result) => sum + result.scannedFiles, 0),
        truncated: diagnostics.length > (input.limit ?? DefaultLimit) || mergeTruncated(results),
      }
    }),
})

const codingLanguageNavigationTools = {
  analyze_symbol_impact: analyzeSymbolImpact,
  find_importers: findImporters,
  find_imports: findImports,
  find_references: findReferences,
  find_symbols: findSymbols,
  language_diagnostics: languageDiagnostics,
  list_exports: listExports,
}
export { codingLanguageNavigationTools }
