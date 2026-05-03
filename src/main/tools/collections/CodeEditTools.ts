/**
 * CodeEditTools — 语义级代码编辑工具集
 *
 * 解决 replace_text / apply_patch 在大文件多轮编辑场景下的核心痛点：
 *   1. read_symbol  — 按函数/类/变量名直接读取代码块，无需知道行号
 *   2. edit_symbol  — 按符号名整体替换函数体，不依赖精确文本匹配
 *   3. fuzzy_patch  — 模糊容错替换：用相似度匹配定位目标行，允许小幅漂移
 */

import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool, WorkspaceAuthorizationDecision } from '../ToolTypes'

function buildWorkspaceMutationSkippedResult(
  authorization: WorkspaceAuthorizationDecision
): Record<string, unknown> {
  return {
    approved: false,
    skipped: true,
    changed: false,
    rootPath: authorization.rootPath,
    rejectionMessage: authorization.rejectionMessage,
    message: authorization.message,
  }
}

// ─── 内部：符号定位 ────────────────────────────────────────────────────────────

/**
 * 在文件行数组中找出符号的起始行（1-based）。
 *
 * 匹配优先级：
 *   1. function / async function / export [default] [async] function <name>
 *   2. const/let/var <name> = / const/let/var <name>:
 *   3. class <name> / export [default] class <name>
 *   4. interface <name> / export interface <name>
 *   5. type <name> = / export type <name> =
 *   6. 方法定义：缩进后紧跟 <name>( 或 async <name>(（对象方法 / 类方法）
 *
 * 返回 { startLine, endLine }（1-based, inclusive），找不到返回 null。
 */
function findSymbolRange(
  lines: string[],
  symbolName: string
): { startLine: number; endLine: number } | null {
  const e = symbolName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  const patterns = [
    // function foo / async function foo / export [default] [async] function foo
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:async\\s+)?function\\s+${e}\\s*[(<]`),
    // const/let/var foo = / const/let/var foo:
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+${e}\\s*[=:<]`),
    // class Foo / export class Foo / export default class Foo
    new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?class\\s+${e}(?:\\s|<|{|$)`),
    // interface Foo / export interface Foo
    new RegExp(`^\\s*(?:export\\s+)?interface\\s+${e}(?:\\s|<|{|$)`),
    // type Foo = / export type Foo =
    new RegExp(`^\\s*(?:export\\s+)?type\\s+${e}\\s*[=<]`),
    // 类/对象方法：  foo( 或 async foo( 或 foo<
    new RegExp(`^\\s+(?:async\\s+)?${e}\\s*[(<]`),
    // 带修饰符的类方法：public/private/protected/static/override ...
    new RegExp(
      `^\\s+(?:(?:public|private|protected|static|override|abstract|readonly)\\s+)*(?:async\\s+)?${e}\\s*[(<]`
    ),
  ]

  let startLine: number | null = null
  for (let i = 0; i < lines.length; i++) {
    if (patterns.some((p) => p.test(lines[i]))) {
      startLine = i + 1
      break
    }
  }

  if (startLine === null) return null
  const endLine = findBlockEnd(lines, startLine - 1)
  return { startLine, endLine }
}

/**
 * 从起始行（0-based index）用括号平衡找代码块结束行（1-based）。
 * 跳过字符串、模板字符串和行注释；处理 {} () [] <> (TS 泛型）。
 */
function findBlockEnd(lines: string[], startIdx: number): number {
  let depth = 0
  let parenDepth = 0
  let typeDepth = 0
  let inReturnType = false
  let hasReturnTypeAnnotation = false
  let returnTypeTokenStarted = false
  let returnTypeObjectDepth = 0
  let inString: string | null = null
  let inTemplateParts = 0
  let blockStarted = false

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]
    let j = 0
    while (j < line.length) {
      const ch = line[j]
      const next = line[j + 1] ?? ''

      if (!inString && ch === '/' && next === '/') break

      if (!inString && ch === '/' && next === '*') {
        j += 2
        while (j < line.length - 1) {
          if (line[j] === '*' && line[j + 1] === '/') {
            j += 2
            break
          }
          j++
        }
        continue
      }

      if (inString) {
        if (ch === '\\') {
          j += 2
          continue
        }
        if (inString === '`') {
          if (ch === '$' && next === '{') {
            inTemplateParts++
            j += 2
            continue
          }
          if (inTemplateParts > 0 && ch === '}') {
            inTemplateParts--
            j++
            continue
          }
        }
        if (ch === inString && inTemplateParts === 0) inString = null
        j++
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        inString = ch
        j++
        continue
      }

      if (!blockStarted) {
        // 泛型 <> — 仅在参数列表外追踪
        if (ch === '<' && parenDepth === 0) {
          typeDepth++
          j++
          continue
        }
        if (ch === '>' && typeDepth > 0 && parenDepth === 0) {
          typeDepth--
          j++
          continue
        }
        if (typeDepth > 0 && parenDepth === 0) {
          j++
          continue
        }

        // 参数列表 ()
        if (ch === '(') {
          parenDepth++
          j++
          continue
        }
        if (ch === ')') {
          parenDepth = Math.max(0, parenDepth - 1)
          if (parenDepth === 0) {
            inReturnType = true
            hasReturnTypeAnnotation = false
            returnTypeTokenStarted = false
            returnTypeObjectDepth = 0
          }
          j++
          continue
        }
        if (parenDepth > 0) {
          j++
          continue
        }

        // 参数列表结束后的区域：可能是函数体，也可能是 `: ReturnType`。
        if (inReturnType) {
          if (/\s/.test(ch)) {
            j++
            continue
          }

          if (!hasReturnTypeAnnotation) {
            if (ch === ':') {
              hasReturnTypeAnnotation = true
              j++
              continue
            }
            if (ch === '{') {
              depth++
              blockStarted = true
              j++
              continue
            }
            if (ch === '=' && next === '>') {
              inReturnType = false
              j += 2
              continue
            }
            inReturnType = false
            continue
          }

          if (ch === '<') {
            typeDepth++
            j++
            continue
          }
          if (ch === '>' && typeDepth > 0) {
            typeDepth--
            j++
            continue
          }

          if (ch === '{' && (typeDepth > 0 || !returnTypeTokenStarted)) {
            returnTypeObjectDepth++
            returnTypeTokenStarted = true
            j++
            continue
          }
          if (ch === '}' && returnTypeObjectDepth > 0) {
            returnTypeObjectDepth--
            j++
            continue
          }

          if (typeDepth > 0 || returnTypeObjectDepth > 0) {
            returnTypeTokenStarted = true
            j++
            continue
          }

          if (ch === '{') {
            depth++
            blockStarted = true
            j++
            continue
          }

          if (ch === '=' && next !== '>') {
            inReturnType = false
            j++
            continue
          }
          if (ch === '=' && next === '>') {
            inReturnType = false
            j += 2
            continue
          }

          returnTypeTokenStarted = true
          j++
          continue
        }

        // 普通块体 {（const/class/直接 {）
        if (ch === '{') {
          depth++
          blockStarted = true
          j++
          continue
        }

        j++
        continue
      }

      // Phase 2：标准括号平衡
      if (ch === '{' || ch === '(' || ch === '[') {
        depth++
      } else if (ch === '}' || ch === ')' || ch === ']') {
        depth--
        if (depth <= 0) return i + 1
      }
      j++
    }

    // 单行声明（type Foo = string 等）
    if (!blockStarted && i === startIdx) {
      const t = line.trim()
      if (
        t.endsWith(';') ||
        (!t.endsWith('{') &&
          !t.endsWith('(') &&
          !t.endsWith(',') &&
          !t.endsWith('<') &&
          t.includes('=') &&
          !t.endsWith('=') &&
          !t.includes('=>'))
      ) {
        return i + 1
      }
    }
  }

  return lines.length
}

// ─── 内部：模糊匹配 ────────────────────────────────────────────────────────────

/** 归一化 Levenshtein 相似度 0~1 */
function similarity(a: string, b: string): number {
  const la = a.trim()
  const lb = b.trim()
  if (la === lb) return 1
  if (!la && !lb) return 1
  if (!la || !lb) return 0
  const maxL = Math.max(la.length, lb.length)
  return 1 - levenshtein(la, lb) / maxL
}

function levenshtein(a: string, b: string): number {
  const m = a.length
  const n = b.length
  // 性能保护：超过 800 字符降为包含检测
  if (m > 800 || n > 800) {
    return a.includes(b) || b.includes(a) ? Math.abs(m - n) : Math.max(m, n)
  }
  // 单行 DP（空间 O(n)）
  let prev = Array.from({ length: n + 1 }, (_, i) => i)
  for (let i = 1; i <= m; i++) {
    const curr = [i]
    for (let j = 1; j <= n; j++) {
      curr[j] =
        a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j], curr[j - 1], prev[j - 1])
    }
    prev = curr
  }
  return prev[n]
}

/**
 * 在 lines 里滑动窗口，找与 searchLines 平均相似度最高的连续片段。
 * 带早退策略：当已积分超过剩余上界无法超越 bestScore 时跳过当前窗口。
 */
function fuzzyFindBlock(
  lines: string[],
  searchLines: string[],
  minScore: number
): { startIdx: number; endIdx: number; score: number } | null {
  const w = searchLines.length
  if (w === 0 || w > lines.length) return null

  let bestScore = minScore - 0.0001
  let bestStart = -1

  for (let i = 0; i <= lines.length - w; i++) {
    let score = 0
    let viable = true
    for (let k = 0; k < w; k++) {
      score += similarity(lines[i + k], searchLines[k])
      // 早退：即使剩余行全部得 1.0 也不可能超越 bestScore
      const maxPossible = (score + (w - k - 1)) / w
      if (maxPossible <= bestScore) {
        viable = false
        break
      }
    }
    if (!viable) continue
    const avg = score / w
    if (avg > bestScore) {
      bestScore = avg
      bestStart = i
    }
  }

  if (bestStart === -1) return null
  return { startIdx: bestStart, endIdx: bestStart + w - 1, score: bestScore }
}

// ─── read_symbol ───────────────────────────────────────────────────────────────

const readSymbol: VelaTool<{
  path: string
  symbol: string
  cwd?: string
  context?: number
}> = {
  description:
    '按符号名（函数名、类名、const 变量名等）直接读取对应代码块，无需知道行号。' +
    '比 read_file 配合 search_in_files 快一步：一次调用即可拿到目标函数的完整实现。' +
    '支持 TypeScript/JavaScript/Python 等主流语言，通过括号平衡算法定位块边界。' +
    '返回 startLine/endLine/content，可直接传给 edit_symbol 或 replace_lines。',
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于当前工作区'),
    symbol: z
      .string()
      .min(1)
      .describe('要查找的符号名，如函数名 buildRecipeStepPlan、类名 BrowserPageWaiter 等'),
    cwd: z.string().optional().describe('可选的工作目录，支持绝对路径'),
    context: z
      .number()
      .int()
      .min(0)
      .max(20)
      .optional()
      .describe('在符号前后额外展示多少行上下文，默认 0'),
  }),
  permissions: ['fs:read'],
  isAvailable: () => true,
  isConcurrencySafe: () => true,
  execute: async ({ path, symbol, cwd, context = 0 }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const fileResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.readFile(path, undefined, undefined, 200000)
        )
      : ctx.workspace.readFile(path, undefined, undefined, 200000))

    const lines = fileResult.content.split('\n')
    const range = findSymbolRange(lines, symbol)

    if (!range) {
      const candidates = lines
        .map((l, i) => {
          const m = l.match(
            /^(?:export\s+)?(?:const|let|var|function|class|interface|type|async function)\s+(\w+)/
          )
          return m ? `  L${i + 1}: ${m[1]}` : null
        })
        .filter(Boolean)
        .slice(0, 20)
      throw new AppError(
        'NOT_FOUND',
        `符号 "${symbol}" 在文件 ${path} 中未找到。\n` +
          (candidates.length
            ? `文件中检测到的顶层符号：\n${candidates.join('\n')}`
            : '提示：用 find_symbols 工具列出文件中所有符号。')
      )
    }

    const startLine = Math.max(1, range.startLine - context)
    const endLine = Math.min(lines.length, range.endLine + context)
    const extractedLines = lines.slice(startLine - 1, endLine)

    return {
      path,
      symbol,
      startLine,
      endLine,
      symbolStartLine: range.startLine,
      symbolEndLine: range.endLine,
      lineCount: endLine - startLine + 1,
      content: extractedLines.join('\n'),
    }
  },
}

// ─── edit_symbol ───────────────────────────────────────────────────────────────

const editSymbol: VelaTool<{
  path: string
  symbol: string
  newContent: string
  cwd?: string
  dryRun?: boolean
}> = {
  description:
    '按符号名整体替换函数/类/变量的完整代码块，是 read_symbol 的配套写操作。' +
    '不需要精确文本匹配，不受多轮编辑后行号漂移影响。' +
    '典型用法：先用 read_symbol 读取当前实现，修改后用 edit_symbol 整体替换。' +
    '支持 dryRun=true 预览将替换哪些行，不实际写入文件。',
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于当前工作区'),
    symbol: z.string().min(1).describe('要替换的符号名'),
    newContent: z.string().describe('替换后的完整代码内容（包括函数签名和函数体）'),
    cwd: z.string().optional().describe('可选的工作目录，支持绝对路径'),
    dryRun: z.boolean().optional().describe('为 true 时只返回预期改动范围，不实际写入文件'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: () => true,
  isConcurrencySafe: () => false,
  execute: async ({ path, symbol, newContent, cwd, dryRun }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const readResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.readFile(path, undefined, undefined, 200000)
        )
      : ctx.workspace.readFile(path, undefined, undefined, 200000))

    const lines = readResult.content.split('\n')
    const range = findSymbolRange(lines, symbol)

    if (!range) {
      throw new AppError(
        'NOT_FOUND',
        `符号 "${symbol}" 在文件 ${path} 中未找到。\n` +
          `提示：先用 read_symbol 或 find_symbols 确认符号名拼写。`
      )
    }

    const original = lines.slice(range.startLine - 1, range.endLine).join('\n')

    if (dryRun) {
      return {
        dryRun: true,
        path,
        symbol,
        willReplaceLines: { from: range.startLine, to: range.endLine },
        originalLineCount: range.endLine - range.startLine + 1,
        newLineCount: newContent.split('\n').length,
        original,
        replacement: newContent,
      }
    }

    const before = lines.slice(0, range.startLine - 1)
    const after = lines.slice(range.endLine)
    const newFileContent = [...before, ...newContent.split('\n'), ...after].join('\n')
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd,
      operation: `替换符号 ${symbol}`,
      targetPath: path,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    const writeResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.writeFile(path, newFileContent, { overwrite: true })
        )
      : ctx.workspace.writeFile(path, newFileContent, { overwrite: true }))

    return {
      ...writeResult,
      dryRun: false,
      path,
      symbol,
      replacedLines: { from: range.startLine, to: range.endLine },
      originalLineCount: range.endLine - range.startLine + 1,
      newLineCount: newContent.split('\n').length,
    }
  },
}

// ─── fuzzy_patch ───────────────────────────────────────────────────────────────

const fuzzyPatch: VelaTool<{
  path: string
  search: string
  replace: string
  cwd?: string
  minScore?: number
  dryRun?: boolean
}> = {
  description:
    '模糊容错代码替换——用相似度匹配定位目标代码块，允许小幅行号漂移和空白差异。' +
    '解决 replace_text 在多轮编辑后因精确匹配失败的问题。' +
    'search 是要查找的代码段（可以有轻微差异），replace 是替换内容。' +
    'minScore 控制匹配严格度（0.75~1.0），默认 0.82，值越高越严格。' +
    '支持 dryRun=true 先预览匹配结果（会返回匹配到的实际行和相似度分数），再决定是否写入。',
  schema: z.object({
    path: z.string().min(1).describe('文件路径，相对于当前工作区'),
    search: z.string().min(1).describe('要查找的代码段，多行文本；支持轻微的空白/注释差异'),
    replace: z.string().describe('替换后的代码内容'),
    cwd: z.string().optional().describe('可选的工作目录，支持绝对路径'),
    minScore: z
      .number()
      .min(0.5)
      .max(1.0)
      .optional()
      .describe('最低匹配相似度，0.5~1.0，默认 0.82；降低可容忍更大差异，升高可避免误匹配'),
    dryRun: z.boolean().optional().describe('为 true 时只返回匹配结果，不实际写入文件'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: () => true,
  isConcurrencySafe: () => false,
  execute: async ({ path, search, replace, cwd, minScore = 0.82, dryRun }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const readResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.readFile(path, undefined, undefined, 200000)
        )
      : ctx.workspace.readFile(path, undefined, undefined, 200000))

    const fileLines = readResult.content.split('\n')
    const searchLines = search.split('\n')
    const match = fuzzyFindBlock(fileLines, searchLines, minScore)

    if (!match) {
      const candidates = fileLines
        .map((line, i) => ({ line: i + 1, score: similarity(line, searchLines[0]) }))
        .filter((c) => c.score > 0.45)
        .sort((a, b) => b.score - a.score)
        .slice(0, 4)

      throw new AppError(
        'NOT_FOUND',
        `fuzzy_patch 未找到足够相似的代码块（minScore=${minScore}，搜索 ${searchLines.length} 行）。\n` +
          `搜索首行：${searchLines[0].trim().slice(0, 80)}\n` +
          (candidates.length
            ? `最相似候选行：\n${candidates.map((c) => `  L${c.line}（相似度 ${c.score.toFixed(2)}）`).join('\n')}\n` +
              `提示：降低 minScore 或用 read_symbol / read_file 确认实际内容后重试。`
            : `提示：文件中没有相似的行，建议先用 read_file 确认目标内容。`)
      )
    }

    const matchedContent = fileLines.slice(match.startIdx, match.endIdx + 1).join('\n')

    if (dryRun) {
      return {
        dryRun: true,
        path,
        matchedLines: { from: match.startIdx + 1, to: match.endIdx + 1 },
        score: Math.round(match.score * 1000) / 1000,
        matchedContent,
        replacement: replace,
        wouldChange: matchedContent !== replace,
      }
    }

    const before = fileLines.slice(0, match.startIdx)
    const after = fileLines.slice(match.endIdx + 1)
    const newContent = [...before, ...replace.split('\n'), ...after].join('\n')
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd,
      operation: '模糊替换代码块',
      targetPath: path,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    const writeResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.writeFile(path, newContent, { overwrite: true })
        )
      : ctx.workspace.writeFile(path, newContent, { overwrite: true }))

    return {
      ...writeResult,
      dryRun: false,
      path,
      replacedLines: { from: match.startIdx + 1, to: match.endIdx + 1 },
      score: Math.round(match.score * 1000) / 1000,
      originalLineCount: match.endIdx - match.startIdx + 1,
      newLineCount: replace.split('\n').length,
    }
  },
}

// ─── 导出 ──────────────────────────────────────────────────────────────────────

export const codeEditTools = {
  read_symbol: readSymbol,
  edit_symbol: editSymbol,
  fuzzy_patch: fuzzyPatch,
}
