/**
 * P2：analyze_symbol_impact
 *
 * 一次返回符号的声明位置、所有引用位置和所有 importer 文件，
 * 供重构/删除前快速了解完整影响范围，避免"改了声明但漏掉调用点"的多轮摩擦。
 */

import { z } from 'zod' 
import type { VelaTool } from '../../ToolTypes'
import { runWithDirectory } from './CodingToolHelpers'

const analyzeSymbolImpact: VelaTool<{
  symbol: string
  path: string
  cwd?: string
  extensions?: string[]
}> = {
  description:
    '一次返回符号的声明位置、所有引用位置和所有 importer 文件，' +
    '供重构/删除前快速了解完整影响范围，避免改了声明但漏掉调用点的多轮摩擦。' +
    '先用它分析，再用 rename_symbol / edit_symbol / delete_file 批量处理。',
  schema: z.object({
    symbol: z.string().min(1).describe('要分析的符号名（函数名、类名、const 等）'),
    path: z
      .string()
      .min(1)
      .describe('符号所在文件路径，相对于工作区根目录；用于精确定位声明和限定 importer 查询'),
    cwd: z.string().optional().describe('可选的工作目录，支持绝对路径'),
    extensions: z
      .array(z.string().min(1))
      .max(10)
      .optional()
      .describe('搜索文件扩展名过滤，默认 ts/tsx/js/jsx'),
  }),
  permissions: ['fs:read'],
  isConcurrencySafe: () => true,
  execute: async ({ symbol, path, cwd, extensions = ['ts', 'tsx', 'js', 'jsx'] }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    // 并发查询：符号声明 + 全局引用 + 该文件的 importer
    const [declarations, references, importers] = await Promise.all([
      // 1. 在目标文件内查找符号声明位置
      runWithDirectory(ctx, cwd, () =>
        ctx.workspace.findSymbols({ query: symbol, path, extensions })
      ).catch(() => []),

      // 2. 全局引用（整词匹配，避免部分命中）
      runWithDirectory(ctx, cwd, () =>
        ctx.workspace.findReferences({ symbol, extensions, exactWord: true, limit: 100 })
      ).catch(() => []),

      // 3. 哪些文件 import 了包含该符号的文件
      runWithDirectory(ctx, cwd, () =>
        ctx.workspace.findImporters({ targetPath: path, extensions, limit: 100 })
      ).catch(() => []),
    ])

    // 过滤出确实匹配名称的声明
    const matchedDeclarations = declarations.filter(
      (s) => s.name === symbol || s.name.toLowerCase() === symbol.toLowerCase()
    )

    // 引用里排除声明自身所在文件的同行（避免声明本身被算作引用）
    const declarationLines = new Set(matchedDeclarations.map((d) => `${d.path}:${d.line}`))
    const externalRefs = references.filter(
      (r) => !declarationLines.has(`${r.path}:${r.line}`)
    )

    // 按文件分组引用，方便模型快速定位
    const refsByFile = new Map<string, number[]>()
    for (const ref of externalRefs) {
      const lines = refsByFile.get(ref.path) ?? []
      lines.push(ref.line)
      refsByFile.set(ref.path, lines)
    }

    return {
      symbol,
      declarationFile: path,
      declarations: matchedDeclarations.map((d) => ({
        path: d.path,
        line: d.line,
        kind: d.kind,
        exported: d.exported,
      })),
      referenceCount: externalRefs.length,
      referenceFiles: [...refsByFile.entries()].map(([filePath, lines]) => ({
        path: filePath,
        lines,
      })),
      importerCount: importers.length,
      importers: importers.slice(0, 30).map((i) => i.path),
      summary:
        `声明 ${matchedDeclarations.length} 处，` +
        `外部引用 ${externalRefs.length} 处（${refsByFile.size} 个文件），` +
        `importer ${importers.length} 个文件。` +
        (externalRefs.length > 0 || importers.length > 0
          ? ' 删除或重命名前需同步处理上述引用和 importer。'
          : ' 未发现外部依赖，可安全删除或重命名。'),
    }
  },
}

const codingSymbolImpactTools = {
  analyze_symbol_impact: analyzeSymbolImpact,
}

export { codingSymbolImpactTools }
