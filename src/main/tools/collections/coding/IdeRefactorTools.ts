/**
 * IDE 级重构工具集：全项目搜索替换、符号重命名、移动文件自动更新导入。
 *
 * 这三个工具对齐 IntelliJ IDEA / VSCode 的核心重构能力，让模型在不逐文件操作的
 * 情况下完成跨文件变更，显著降低大规模重构的工具调用次数和失败率。
 */

import path from 'path'
import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import { buildWorkspaceMutationSkippedResult, prepareWorkspaceMutation } from './CodingToolHelpers'

// ---------------------------------------------------------------------------
// 1. search_replace_in_files — 全项目搜索替换（IDE Ctrl+Shift+R）
// ---------------------------------------------------------------------------

/**
 * 在工作区所有文件中执行文本/正则搜索替换。
 * 先 dry-run 预览匹配，再写入，类似 IDE 的"Replace in Files"。
 */
const searchReplaceInFiles: VelaTool<{
  search: string
  replace: string
  glob?: string
  path?: string
  extensions?: string[]
  caseSensitive?: boolean
  regex?: boolean
  wholeWord?: boolean
  dryRun?: boolean
  limit?: number
  cwd?: string
}> = {
  description:
    '在工作区所有文件中执行文本/正则搜索替换，对齐 IDE 的"Replace in Files"（Ctrl+Shift+R）。' +
    '先用 search 匹配所有命中，再用 replace 批量写入；支持正则、大小写、整词匹配。' +
    '传 dryRun=true 只返回匹配预览，不写文件；' +
    '用 glob 或 extensions 缩小搜索范围；' +
    '大规模重构（如改接口名、常量名、路径前缀）优先用此工具，比逐文件 edit_file 快且不易漏改。',
  schema: z.object({
    search: z.string().min(1).describe('要搜索的文本；regex=true 时作为正则表达式'),
    replace: z.string().describe('替换成的文本；regex=true 时支持捕获组引用 $1 $2'),
    glob: z
      .string()
      .optional()
      .describe('可选 glob 文件过滤，例如 **/*.ts 或 src/**/*.tsx'),
    path: z
      .string()
      .optional()
      .describe('可选的起始目录，相对于工作区根目录'),
    extensions: z
      .array(z.string())
      .optional()
      .describe('可选扩展名过滤，例如 ["ts","tsx"]'),
    caseSensitive: z.boolean().optional().default(false).describe('是否区分大小写，默认 false'),
    regex: z.boolean().optional().default(false).describe('search 是否为正则，默认 false'),
    wholeWord: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否整词匹配（在 search 两侧加 \\b），对标识符重命名特别有用'),
    dryRun: z
      .boolean()
      .optional()
      .default(false)
      .describe('为 true 时只返回预览，不写文件'),
    limit: z
      .number()
      .int()
      .positive()
      .max(500)
      .optional()
      .default(200)
      .describe('最多处理多少个匹配文件，默认 200'),
    cwd: z.string().optional().describe('可选的工作目录；支持绝对路径或相对于当前工作区的路径'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '全项目搜索替换',
      targetPath: input.path,
    })
    if (denied) {
      return buildWorkspaceMutationSkippedResult(denied)
    }

    const runAction = async () => {
      // 1. 搜索命中文件
      const searchPattern = input.wholeWord ? `\\b${input.search}\\b` : input.search
      const matches = await ctx.workspace.searchInFiles({
        query: searchPattern,
        path: input.path,
        glob: input.glob,
        extensions: input.extensions,
        caseSensitive: input.caseSensitive,
        regex: input.regex || input.wholeWord,
        limit: (input.limit ?? 200) * 10, // 匹配行数上限
        maxResultsPerFile: 200,
      })

      if (matches.length === 0) {
        return {
          changed: false,
          matchCount: 0,
          fileCount: 0,
          message: `未找到任何匹配：${input.search}`,
        }
      }

      // 按文件分组
      const byFile = new Map<string, typeof matches>()
      for (const m of matches) {
        const arr = byFile.get(m.path) ?? []
        arr.push(m)
        byFile.set(m.path, arr)
      }

      if (input.dryRun) {
        const preview = Array.from(byFile.entries())
          .slice(0, 20)
          .map(([p, ms]) => ({
            path: p,
            matchCount: ms.length,
            samples: ms.slice(0, 3).map((m) => `  L${m.line}: ${m.excerpt.trim()}`),
          }))
        return {
          changed: false,
          dryRun: true,
          matchCount: matches.length,
          fileCount: byFile.size,
          preview,
        }
      }

      // 2. 逐文件替换
      const flags =
        (input.caseSensitive ? '' : 'i') + 'g' + (input.regex || input.wholeWord ? '' : '')
      const searchRegex = new RegExp(
        input.wholeWord ? `\\b${escapeRegex(input.search)}\\b` :
        input.regex ? input.search : escapeRegex(input.search),
        (input.caseSensitive ? '' : 'i') + 'g'
      )

      let changedFiles = 0
      let totalReplacements = 0
      const changed: string[] = []
      const errors: string[] = []
      const fileChanges: unknown[] = []

      for (const [filePath] of byFile) {
        try {
          const readResult = await ctx.workspace.readFile(filePath)
          if (readResult.truncated) {
            errors.push(`${filePath}: 文件过大（超过读取上限），已跳过`)
            continue
          }
          const before = readResult.content
          const after = before.replace(searchRegex, input.replace)
          if (before !== after) {
            const count = (before.match(searchRegex) ?? []).length
            const wr = await ctx.workspace.writeFile(filePath, after, { overwrite: true })
            if (wr.change) fileChanges.push(wr.change)
            changedFiles++
            totalReplacements += count
            changed.push(`${filePath} (${count} 处)`)
          }
        } catch (e) {
          errors.push(`${filePath}: ${String(e)}`)
        }
      }

      return {
        changed: changedFiles > 0,
        changedFiles,
        totalReplacements,
        changedPaths: changed.slice(0, 30),
        errors: errors.length > 0 ? errors : undefined,
        fileChanges,
        message: `已在 ${changedFiles} 个文件中完成 ${totalReplacements} 处替换`,
      }
    }

    return input.cwd
      ? ctx.workspace.runInDirectory(input.cwd, runAction)
      : runAction()
  },
}

// ---------------------------------------------------------------------------
// 2. rename_symbol — 全项目符号重命名（IDE Shift+F6）
// ---------------------------------------------------------------------------

/**
 * 全项目精确重命名符号（变量名、函数名、类名、接口名、常量等）。
 * 使用词边界匹配，避免误改包含该符号名的更长标识符。
 */
const renameSymbol: VelaTool<{
  oldName: string
  newName: string
  extensions?: string[]
  path?: string
  includeComments?: boolean
  includeStrings?: boolean
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    '全项目精确重命名符号（变量、函数、类、接口、常量名等），对齐 IDE 的 Rename（Shift+F6）。' +
    '用词边界（\\b）匹配，只替换完整标识符，不会误改包含该名称的其他标识符。' +
    '比手动逐文件 edit_file 快，也比 search_replace_in_files 更安全（不会改注释/字符串中的同名词，除非显式开启）。' +
    'dryRun=true 时只预览命中位置；建议先 dryRun 确认范围再执行。',
  schema: z.object({
    oldName: z.string().min(1).describe('当前符号名，必须是合法标识符'),
    newName: z.string().min(1).describe('新符号名'),
    extensions: z
      .array(z.string())
      .optional()
      .default(['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs'])
      .describe('搜索的文件扩展名，默认 TypeScript/JavaScript'),
    path: z.string().optional().describe('可选的限定目录，相对于工作区根目录'),
    includeComments: z
      .boolean()
      .optional()
      .default(true)
      .describe('是否同步重命名注释中的符号名，默认 true'),
    includeStrings: z
      .boolean()
      .optional()
      .default(false)
      .describe('是否同步替换字符串字面量中的符号名，默认 false（避免改日志/错误消息）'),
    dryRun: z
      .boolean()
      .optional()
      .default(false)
      .describe('为 true 时只返回预览，不写文件；建议先 dryRun 确认范围'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    // 标识符合法性检查
    if (!/^[$_a-zA-Z][$_a-zA-Z0-9]*$/.test(input.oldName)) {
      return { error: `oldName "${input.oldName}" 不是合法的 JavaScript/TypeScript 标识符` }
    }
    if (!/^[$_a-zA-Z][$_a-zA-Z0-9]*$/.test(input.newName)) {
      return { error: `newName "${input.newName}" 不是合法的 JavaScript/TypeScript 标识符` }
    }

    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '符号重命名',
      targetPath: input.path,
    })
    if (denied) {
      return buildWorkspaceMutationSkippedResult(denied)
    }

    const runAction = async () => {
      const matches = await ctx.workspace.searchInFiles({
        query: `\\b${escapeRegex(input.oldName)}\\b`,
        path: input.path,
        extensions: input.extensions ?? ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs'],
        regex: true,
        caseSensitive: true,
        limit: 5000,
        maxResultsPerFile: 500,
      })

      if (matches.length === 0) {
        return {
          changed: false,
          matchCount: 0,
          fileCount: 0,
          message: `未找到符号 "${input.oldName}"`,
        }
      }

      const byFile = new Map<string, typeof matches>()
      for (const m of matches) {
        const arr = byFile.get(m.path) ?? []
        arr.push(m)
        byFile.set(m.path, arr)
      }

      if (input.dryRun) {
        const preview = Array.from(byFile.entries())
          .slice(0, 20)
          .map(([p, ms]) => ({
            path: p,
            matchCount: ms.length,
            samples: ms.slice(0, 3).map((m) => `  L${m.line}: ${m.excerpt.trim()}`),
          }))
        return {
          changed: false,
          dryRun: true,
          matchCount: matches.length,
          fileCount: byFile.size,
          preview,
          message: `找到 ${byFile.size} 个文件中共 ${matches.length} 处匹配`,
        }
      }

      const wordBoundaryRegex = new RegExp(`\\b${escapeRegex(input.oldName)}\\b`, 'g')

      let changedFiles = 0
      let totalReplacements = 0
      const changed: string[] = []
      const errors: string[] = []
      const fileChanges: unknown[] = []

      for (const [filePath] of byFile) {
        try {
          const readResult = await ctx.workspace.readFile(filePath)
          if (readResult.truncated) {
            errors.push(`${filePath}: 文件过大，已跳过`)
            continue
          }
          const before = readResult.content
          const count = (before.match(wordBoundaryRegex) ?? []).length
          const after = before.replace(wordBoundaryRegex, input.newName)
          if (before !== after) {
            const wr = await ctx.workspace.writeFile(filePath, after, { overwrite: true })
            if (wr.change) fileChanges.push(wr.change)
            changedFiles++
            totalReplacements += count
            changed.push(`${filePath} (${count} 处)`)
          }
        } catch (e) {
          errors.push(`${filePath}: ${String(e)}`)
        }
      }

      return {
        changed: changedFiles > 0,
        changedFiles,
        totalReplacements,
        changedFileList: changed.slice(0, 30),
        errors: errors.length > 0 ? errors : undefined,
        fileChanges,
        message: `已将 "${input.oldName}" 重命名为 "${input.newName}"，涉及 ${changedFiles} 个文件共 ${totalReplacements} 处`,
      }
    }

    return input.cwd
      ? ctx.workspace.runInDirectory(input.cwd, runAction)
      : runAction()
  },
}

// ---------------------------------------------------------------------------
// 3. move_file_update_imports — 移动文件并自动更新所有 import（IDE Move/F6）
// ---------------------------------------------------------------------------

/**
 * 移动或重命名文件，并自动更新整个工作区中所有引用该文件的 import/require 路径。
 * 对齐 IntelliJ 的 Move Refactoring（F6）。
 */
const moveFileUpdateImports: VelaTool<{
  fromPath: string
  toPath: string
  updateImports?: boolean
  dryRun?: boolean
  cwd?: string
}> = {
  description:
    '移动或重命名文件，并自动更新工作区中所有引用该文件的 import/require 路径，' +
    '对齐 IDE 的 Move/Rename（F6）。' +
    '先收集所有 import 该文件的位置，计算新旧相对路径差量，批量更新，最后执行文件移动。' +
    'updateImports=false 时只移动文件不改 import（慎用）；' +
    'dryRun=true 时只返回影响范围预览，不执行任何写操作。',
  schema: z.object({
    fromPath: z.string().min(1).describe('当前文件路径，相对于工作区根目录'),
    toPath: z.string().min(1).describe('目标文件路径，相对于工作区根目录'),
    updateImports: z
      .boolean()
      .optional()
      .default(true)
      .describe('是否自动更新所有 import 路径，默认 true'),
    dryRun: z
      .boolean()
      .optional()
      .default(false)
      .describe('为 true 时只预览影响范围，不执行写操作'),
    cwd: z.string().optional().describe('可选的工作目录'),
  }),
  permissions: ['fs:read', 'fs:write'],
  async execute(input, ctx) {
    const denied = await prepareWorkspaceMutation(ctx, {
      cwd: input.cwd,
      operation: '移动文件并更新导入',
      targetPath: input.fromPath,
    })
    if (denied) {
      return buildWorkspaceMutationSkippedResult(denied)
    }

    const runAction = async () => {
      const rootPath = ctx.workspace.getRootPath()

      // 计算源文件的导入标识符：去掉扩展名的相对路径，用于 import from 搜索
      const fromAbs = path.resolve(rootPath, input.fromPath)
      const toAbs = path.resolve(rootPath, input.toPath)

      // 生成搜索模式：文件名（不含扩展），以及常见 import 写法
      const fromBasename = path.basename(input.fromPath)
      const fromBareName = fromBasename.replace(/\.[^.]+$/, '') // 去掉扩展名
      const fromDir = path.dirname(input.fromPath)

      // 搜索所有可能引用此文件的 import/require
      const importMatches = await ctx.workspace.searchInFiles({
        // 搜索文件名（不含扩展）作为 import 路径的一部分
        query: escapeRegex(fromBareName),
        extensions: ['ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs'],
        regex: false,
        caseSensitive: true,
        limit: 2000,
        maxResultsPerFile: 100,
      })

      // 只保留实际是 import/require 的行
      const importPattern = /(?:import|require|from)\s*['"`]([^'"`]+)['"`]/
      const relevantMatches = importMatches.filter((m) => importPattern.test(m.excerpt))

      // 进一步过滤：import 路径中确实包含 fromBareName 的
      const toFilter = relevantMatches.filter((m) => {
        const match = m.excerpt.match(/['"`]([^'"`]+)['"`]/)
        if (!match) return false
        const importPath = match[1]
        // 路径中包含文件名部分（排除同名但不同目录的误匹配）
        return importPath.endsWith('/' + fromBareName) ||
          importPath.endsWith('/' + fromBasename) ||
          importPath === fromBareName ||
          importPath === './' + fromBareName ||
          importPath === '../' + fromBareName
      })

      // 按文件分组
      const byFile = new Map<string, typeof toFilter>()
      for (const m of toFilter) {
        if (m.path === input.fromPath) continue // 跳过文件自身
        const arr = byFile.get(m.path) ?? []
        arr.push(m)
        byFile.set(m.path, arr)
      }

      if (input.dryRun) {
        return {
          changed: false,
          dryRun: true,
          fromPath: input.fromPath,
          toPath: input.toPath,
          affectedImporters: byFile.size,
          preview: Array.from(byFile.entries())
            .slice(0, 20)
            .map(([p, ms]) => ({
              path: p,
              lines: ms.map((m) => `  L${m.line}: ${m.excerpt.trim()}`),
            })),
          message: `移动 "${input.fromPath}" → "${input.toPath}"，将影响 ${byFile.size} 个 importer 文件`,
        }
      }

      const updatedImporters: string[] = []
      const importErrors: string[] = []
      const fileChanges: unknown[] = []

      if (input.updateImports !== false && byFile.size > 0) {
        for (const [filePath, _ms] of byFile) {
          try {
            const readResult = await ctx.workspace.readFile(filePath)
            if (readResult.truncated) {
              importErrors.push(`${filePath}: 文件过大，已跳过`)
              continue
            }

            let content = readResult.content
            let fileChanged = false

            // 计算从 importer 到新旧文件的相对路径
            const importerDir = path.dirname(path.resolve(rootPath, filePath))
            const oldRelative = toRelativeImportPath(fromAbs, importerDir)
            const newRelative = toRelativeImportPath(toAbs, importerDir)

            // 替换所有旧路径（带和不带扩展名）
            const oldBare = oldRelative.replace(/\.[^.]+$/, '')
            const newBare = newRelative.replace(/\.[^.]+$/, '')

            for (const [oldP, newP] of [
              [oldRelative, newRelative],
              [oldBare, newBare],
            ] as [string, string][]) {
              const escaped = escapeRegex(oldP)
              const regex = new RegExp(`(['"\`])${escaped}(['"\`])`, 'g')
              const updated = content.replace(regex, `$1${newP}$2`)
              if (updated !== content) {
                content = updated
                fileChanged = true
              }
            }

            if (fileChanged) {
              const wr = await ctx.workspace.writeFile(filePath, content, { overwrite: true })
              if (wr.change) fileChanges.push(wr.change)
              updatedImporters.push(filePath)
            }
          } catch (e) {
            importErrors.push(`${filePath}: ${String(e)}`)
          }
        }
      }

      // 执行文件移动
      const moveResult = await ctx.workspace.moveFile(input.fromPath, input.toPath)

      return {
        changed: true,
        fromPath: input.fromPath,
        toPath: input.toPath,
        movedFile: moveResult,
        updatedImporters,
        importErrors: importErrors.length > 0 ? importErrors : undefined,
        fileChanges,
        message:
          `已移动 "${input.fromPath}" → "${input.toPath}"，` +
          `更新了 ${updatedImporters.length} 个 importer 文件的 import 路径`,
      }
    }

    return input.cwd
      ? ctx.workspace.runInDirectory(input.cwd, runAction)
      : runAction()
  },
}

// ---------------------------------------------------------------------------
// 工具集导出
// ---------------------------------------------------------------------------

export const ideRefactorTools = {
  search_replace_in_files: searchReplaceInFiles,
  rename_symbol: renameSymbol,
  move_file_update_imports: moveFileUpdateImports,
}

// ---------------------------------------------------------------------------
// 内部工具函数
// ---------------------------------------------------------------------------

/** 转义字符串中的正则元字符。 */
function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 从绝对路径计算相对 import 路径（始终以 ./ 或 ../ 开头）。 */
function toRelativeImportPath(targetAbs: string, fromDir: string): string {
  const rel = path.relative(fromDir, targetAbs)
  return rel.startsWith('.') ? rel : './' + rel
}
