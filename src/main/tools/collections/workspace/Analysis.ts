/**
 * 代码分析工具集：死代码检测、依赖分析、导出覆盖率检查。
 *
 * 这些工具帮助模型在重构前快速定位可安全删除的代码，
 * 减少"改了一个文件却不知道影响哪里"的盲目操作。
 */
import { z } from 'zod'

import { logRuntime } from '@velaros/core/logger'
import { isTrue } from '@velaros/core/typeGuards'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import type { VelaTool } from './Types'

const log = logRuntime.tag('WorkspaceAnalysisTools')

// ---------------------------------------------------------------------------
// find_unused_exports — 查找没有 importer 的导出（死代码预警）
// ---------------------------------------------------------------------------

const findUnusedExports: VelaTool<{
  path?: string
  extensions?: string[]
  excludeIndexFiles?: boolean
  excludePatterns?: string[]
  cwd?: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '在工作区内查找没有被任何其他文件 import 的导出符号（死代码）。' +
      '工具内部枚举导出并解析引用关系；返回零引用的导出列表。重构前先运行，可以初步确认哪些导出可能未被使用。' +
      '注意：入口文件（index.ts、main.ts）的导出即使被外部使用也可能显示为"未使用"——' +
      '建议用 excludePatterns 排除它们，或手动确认。',
  }),
  permissions: ['fs:read'],
  schema: z.object({
    path: z.string().optional().describe('限定扫描目录，相对于工作区根目录；省略时扫描全部'),
    extensions: z
      .array(z.string())
      .optional()
      .default(['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs'])
      .describe('文件扩展名过滤，默认扫描常见 JS/TS 文件'),
    excludeIndexFiles: z
      .boolean()
      .optional()
      .default(true)
      .describe('是否排除 index.ts/index.tsx（通常是公共导出聚合文件，排除可减少误报）'),
    excludePatterns: z
      .array(z.string())
      .optional()
      .default([])
      .describe(
        '路径片段排除列表，含有这些片段的文件将被跳过（如 ["stories", "test", "spec", "mock"]）'
      ),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  async execute(input, ctx) {
    const runAction = async () => {
      const kernel = await ctx.workspace.kernel()
      const defaultExclude = input.excludePatterns ?? []

      const shouldExclude = (filePath: string): boolean => {
        if (input.excludeIndexFiles) {
          const base = filePath.split('/').pop() ?? ''
          if (base === 'index.ts' || base === 'index.tsx') return true
        }
        return defaultExclude.some((p) => filePath.includes(p))
      }

      // 1. List all code files, extract exported symbols via kernel
      const ext = input.extensions ?? ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs']
      const files = await kernel.listFiles({
        path: input.path,
        recursive: true,
        maxDepth: 12,
        maxFiles: 2000,
      })
      const codeFiles = files.filter(
        (f) =>
          f.type === 'file' && ext.some((e) => f.path.endsWith(`.${e}`)) && !shouldExclude(f.path)
      )

      type ExportedSymbol = { name: string; kind: string; path: string; line: number }
      const allExports: ExportedSymbol[] = []
      for (const file of codeFiles) {
        const symbols = await kernel.listSymbols(file.path)
        for (const sym of symbols as Array<{
          name: string
          kind?: string
          exported?: boolean
          line?: number
          range?: { startLine?: number }
          metadata?: Record<string, unknown>
        }>) {
          if (sym.exported || isTrue(sym.metadata?.exported)) {
            allExports.push({
              name: sym.name,
              kind: sym.kind ?? 'unknown',
              path: file.path,
              line: sym.range?.startLine ?? sym.line ?? 0,
            })
          }
        }
      }

      if (allExports.isEmpty) {
        return { unusedCount: 0, unused: [], scannedExports: 0, message: '未找到任何导出符号' }
      }

      // 2. For each exported symbol, check if it's referenced anywhere outside its own file
      const unused: ExportedSymbol[] = []
      const CONCURRENCY = 20
      for (let i = 0; i < allExports.length; i += CONCURRENCY) {
        const batch = allExports.slice(i, i + CONCURRENCY)
        const results = await Promise.all(
          batch.map(async (sym) => {
            try {
              const searchResult = await kernel.search({ query: sym.name, maxResults: 10 })
              const externalRefs = searchResult.hits.filter((h) => h.path !== sym.path)
              return externalRefs.isEmpty ? sym : null
            } catch (error) {
              log.debug('搜索导出符号引用失败，跳过该符号', {
                symbol: sym.name,
                path: sym.path,
                error: String(error),
              })
              return null
            }
          })
        )
        for (const sym of results) {
          if (sym) unused.push(sym)
        }
      }

      return {
        unusedCount: unused.length,
        scannedExports: allExports.length,
        unused: unused.slice(0, 200),
        message: unused.isEmpty
          ? `已扫描 ${allExports.length} 个导出，未发现疑似死代码`
          : `已扫描 ${allExports.length} 个导出，发现 ${unused.length} 个疑似未使用的导出（前 ${Math.min(unused.length, 200)} 条）`,
        tip: '建议手动确认后再删除；入口文件、动态引用和反射场景可能有误报',
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// read_symbol — 按符号名精确读取函数/类/变量代码块（不需要知道行号）
// ---------------------------------------------------------------------------

const readSymbol: VelaTool<{
  path: string
  symbol: string
  context?: number
  cwd?: string
}> = {
  description: toolDescription({
    categoryId: 'workspace-inspect',
    description:
      '按符号名（函数名、类名、const 变量名等）直接读取对应代码块，无需知道行号。' +
      '比「先读后搜」两轮更少调用：一次即可拿到目标符号的实现块。' +
      '支持 TypeScript/JavaScript/Python 等主流语言，通过括号平衡算法定位块边界。' +
      '返回 startLine/endLine/content，可直接用于编辑事务中的 replace_symbol 类操作。',
  }),
  permissions: ['fs:read'],
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    symbol: z
      .string()
      .min(1)
      .describe('要查找的符号名，如函数名 buildRecipeStepPlan、类名 BrowserPageWaiter 等'),
    context: z
      .number()
      .int()
      .min(0)
      .max(20)
      .optional()
      .default(0)
      .describe('在符号前后额外展示多少行上下文，默认 0'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  async execute(input, ctx) {
    const runAction = async () => {
      const kernel = await ctx.workspace.kernel()

      // 1. Use kernel's symbol index (TypeScript adapter) to find the symbol
      const symbols = (await kernel.listSymbols(input.path)) as Array<{
        name: string
        kind?: string
        range?: { startLine?: number; endLine?: number }
        line?: number
      }>

      const match =
        symbols.find((s) => s.name === input.symbol) ??
        symbols.find((s) => s.name.toLowerCase() === input.symbol.toLowerCase())

      if (!match) {
        // Fallback: resolve via target API which uses all registered adapters
        const resolved = await kernel.resolveTarget({
          path: input.path,
          target: { symbol: { name: input.symbol } },
        })
        if (resolved.status !== 'resolved') {
          return {
            error: `在 "${input.path}" 中未找到符号 "${input.symbol}"。可先列出该文件的符号索引再核对名称。`,
          }
        }
        const startLine = resolved.target.range?.startLine ?? 1
        const endLine = resolved.target.range?.endLine ?? startLine
        const ctx2 = input.context ?? 0
        const result = await kernel.read({
          path: input.path,
          range: { startLine: Math.max(1, startLine - ctx2), endLine: endLine + ctx2 },
        })
        return {
          path: input.path,
          symbol: input.symbol,
          startLine: Math.max(1, startLine - ctx2),
          endLine: endLine + ctx2,
          symbolStartLine: startLine,
          symbolEndLine: endLine,
          content: result.content ?? '',
          totalLines: endLine + ctx2 - Math.max(1, startLine - ctx2) + 1,
        }
      }

      // 2. Read the symbol's line range from the kernel
      const startLine = match.range?.startLine ?? match.line ?? 1
      const endLine = match.range?.endLine ?? startLine
      const ctx2 = input.context ?? 0
      const result = await kernel.read({
        path: input.path,
        range: { startLine: Math.max(1, startLine - ctx2), endLine: endLine + ctx2 },
      })

      return {
        path: input.path,
        symbol: input.symbol,
        kind: match.kind,
        startLine: Math.max(1, startLine - ctx2),
        endLine: endLine + ctx2,
        symbolStartLine: startLine,
        symbolEndLine: endLine,
        content: result.content ?? '',
        totalLines: endLine + ctx2 - Math.max(1, startLine - ctx2) + 1,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

export const codingAnalysisTools = {
  find_unused_exports: findUnusedExports,
  read_symbol: readSymbol,
}
