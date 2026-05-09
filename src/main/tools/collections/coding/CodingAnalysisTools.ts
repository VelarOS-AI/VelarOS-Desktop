/**
 * 代码分析工具集：死代码检测、依赖分析、导出覆盖率检查。
 *
 * 这些工具帮助模型在重构前快速定位可安全删除的代码，
 * 减少"改了一个文件却不知道影响哪里"的盲目操作。
 */

import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'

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
  description:
    '在工作区内查找没有被任何其他文件 import 的导出符号（死代码）。' +
    '通过 find_symbols 枚举所有导出，再用 find_importers 检查是否有引用，' +
    '返回零引用的导出列表。重构前先运行，可以安全确认哪些导出可以删除。' +
    '注意：入口文件（index.ts、main.ts）的导出即使被外部使用也可能显示为"未使用"——' +
    '建议用 excludePatterns 排除它们，或手动确认。',
  permissions: ['fs:read'],
  schema: z.object({
    path: z.string().optional().describe('限定扫描目录，相对于工作区根目录；省略时扫描全部'),
    extensions: z
      .array(z.string())
      .optional()
      .default(['ts', 'tsx'])
      .describe('文件扩展名过滤，默认只扫描 .ts/.tsx'),
    excludeIndexFiles: z
      .boolean()
      .optional()
      .default(true)
      .describe('是否排除 index.ts/index.tsx（通常是公共导出聚合文件，排除可减少误报）'),
    excludePatterns: z
      .array(z.string())
      .optional()
      .default([])
      .describe('路径片段排除列表，含有这些片段的文件将被跳过（如 ["stories", "test", "spec", "mock"]）'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  async execute(input, ctx) {
    const runAction = async () => {
      // 1. 枚举工作区所有导出符号
      const allExports = await ctx.workspace.findSymbols({
        path: input.path,
        exportedOnly: true,
        extensions: input.extensions,
      })

      if (allExports.length === 0) {
        return {
          unusedCount: 0,
          unused: [],
          scannedExports: 0,
          message: '未找到任何导出符号',
        }
      }

      // 2. 构建排除列表
      const defaultExclude = input.excludePatterns ?? []
      const shouldExclude = (filePath: string): boolean => {
        if (input.excludeIndexFiles) {
          const base = filePath.split('/').pop() ?? ''
          if (base === 'index.ts' || base === 'index.tsx') return true
        }
        return defaultExclude.some((p) => filePath.includes(p))
      }

      // 3. 按文件分组，对每个导出检查 importer
      const filteredExports = allExports.filter((sym) => !shouldExclude(sym.path))

      const unused: Array<{
        symbol: string
        kind: string
        path: string
        line: number
      }> = []

      // 并发限制：每次最多同时查询 20 个
      const CONCURRENCY = 20
      for (let i = 0; i < filteredExports.length; i += CONCURRENCY) {
        const batch = filteredExports.slice(i, i + CONCURRENCY)
        const results = await Promise.all(
          batch.map(async (sym) => {
            try {
              const importers = await ctx.workspace.findImporters({
                targetPath: sym.path,
                extensions: input.extensions,
              })
              // findImporters 返回导入该文件的文件列表；
              // 如果 importers 为空，说明没有其他文件引用这个文件，
              // 进一步检查该 symbol 是否被直接引用
              if (importers.length === 0) {
                return sym // 整个文件无 importer，导出必然未使用
              }
              // 文件有 importer，但某个具体 symbol 是否被使用需要 findReferences
              const refs = await ctx.workspace.findReferences({
                symbol: sym.name,
                extensions: input.extensions,
                exactWord: true,
              })
              // 只统计不在自身文件里的引用
              const externalRefs = refs.filter((r) => r.path !== sym.path)
              return externalRefs.length === 0 ? sym : null
            } catch {
              return null
            }
          }),
        )
        for (const sym of results) {
          if (sym) {
            unused.push({
              symbol: sym.name,
              kind: sym.kind,
              path: sym.path,
              line: sym.line,
            })
          }
        }
      }

      return {
        unusedCount: unused.length,
        scannedExports: filteredExports.length,
        unused: unused.slice(0, 200),
        message:
          unused.length === 0
            ? `已扫描 ${filteredExports.length} 个导出，未发现疑似死代码`
            : `已扫描 ${filteredExports.length} 个导出，发现 ${unused.length} 个疑似未使用的导出（前 ${Math.min(unused.length, 200)} 条）`,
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
  description:
    '按符号名（函数名、类名、const 变量名等）直接读取对应代码块，无需知道行号。' +
    '比 read_file 配合 search_in_files 快一步：一次调用即可拿到目标函数的完整实现。' +
    '支持 TypeScript/JavaScript/Python 等主流语言，通过括号平衡算法定位块边界。' +
    '返回 startLine/endLine/content，可直接传给 edit_symbol 或 replace_lines。',
  permissions: ['fs:read'],
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于工作区根目录'),
    symbol: z.string().min(1).describe('要查找的符号名，如函数名 buildRecipeStepPlan、类名 BrowserPageWaiter 等'),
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
      // 读取完整文件内容
      const readResult = await ctx.workspace.readFile(input.path, undefined, undefined, 200_000)
      if (readResult.truncated) {
        return {
          error: `文件 "${input.path}" 超过 200000 字符读取上限，无法定位符号。请用 search_in_files 先缩小范围。`,
        }
      }

      const lines = readResult.content.split('\n')
      const symbolLower = input.symbol.toLowerCase()

      // 查找符号起始行：支持 function/const/let/var/class/interface/type/enum 前缀
      const patterns = [
        new RegExp(`^\\s*(?:export\\s+)?(?:async\\s+)?function\\s+${escapeRegex(input.symbol)}\\b`),
        new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${escapeRegex(input.symbol)}\\s*[=:]`),
        new RegExp(`^\\s*(?:export\\s+)?(?:abstract\\s+)?class\\s+${escapeRegex(input.symbol)}\\b`),
        new RegExp(`^\\s*(?:export\\s+)?interface\\s+${escapeRegex(input.symbol)}\\b`),
        new RegExp(`^\\s*(?:export\\s+)?type\\s+${escapeRegex(input.symbol)}\\s*[=<]`),
        new RegExp(`^\\s*(?:export\\s+)?enum\\s+${escapeRegex(input.symbol)}\\b`),
      ]

      let startIdx = -1
      for (let i = 0; i < lines.length; i++) {
        if (patterns.some((p) => p.test(lines[i]))) {
          startIdx = i
          break
        }
      }

      if (startIdx === -1) {
        // 宽松回退：包含符号名的行
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].toLowerCase().includes(symbolLower) && lines[i].includes(input.symbol)) {
            startIdx = i
            break
          }
        }
        if (startIdx === -1) {
          return {
            error: `在文件 "${input.path}" 中未找到符号 "${input.symbol}"。请确认符号名拼写或使用 find_symbols 查找。`,
          }
        }
      }

      // 用括号平衡算法确定块结束行
      let endIdx = startIdx
      let depth = 0
      let foundOpen = false
      for (let i = startIdx; i < lines.length; i++) {
        for (const ch of lines[i]) {
          if (ch === '{') {
            depth++
            foundOpen = true
          } else if (ch === '}') {
            depth--
            if (foundOpen && depth === 0) {
              endIdx = i
              break
            }
          }
        }
        if (foundOpen && depth === 0 && endIdx > startIdx) break
        // 单行声明（无花括号）
        if (!foundOpen && i > startIdx && lines[i].trim() === '') {
          endIdx = i - 1
          break
        }
      }
      if (endIdx === startIdx && !foundOpen) {
        // 单行无块：只到当前行
        endIdx = startIdx
      }

      // 加上 context
      const ctxLines = input.context ?? 0
      const resultStart = Math.max(0, startIdx - ctxLines)
      const resultEnd = Math.min(lines.length - 1, endIdx + ctxLines)

      const content = lines.slice(resultStart, resultEnd + 1).join('\n')

      return {
        path: input.path,
        symbol: input.symbol,
        startLine: resultStart + 1,
        endLine: resultEnd + 1,
        symbolStartLine: startIdx + 1,
        symbolEndLine: endIdx + 1,
        content,
        totalLines: resultEnd - resultStart + 1,
      }
    }

    return input.cwd ? ctx.workspace.runInDirectory(input.cwd, runAction) : runAction()
  },
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// ---------------------------------------------------------------------------
// 导出
// ---------------------------------------------------------------------------

export const codingAnalysisTools = {
  find_unused_exports: findUnusedExports,
  read_symbol: readSymbol,
}
