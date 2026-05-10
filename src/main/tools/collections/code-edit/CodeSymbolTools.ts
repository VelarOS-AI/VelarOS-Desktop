import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { buildWorkspaceMutationSkippedResult } from './CodeEditToolHelpers'
import { findSymbolRange } from './SymbolRangeHelper'
import { validateBracketBalance } from './BracketBalanceValidator'

/** 按符号名读取代码块。 */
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

    // 读取整文件后在内存中找符号范围，避免调用方先知道行号。
    const fileResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.readFile(path, undefined, undefined, 200000)
        )
      : ctx.workspace.readFile(path, undefined, undefined, 200000))

    const lines = fileResult.content.split('\n')
    const range = findSymbolRange(lines, symbol, path)

    if (!range) {
      // 找不到目标时列出最多 20 个顶层候选符号，帮助模型修正 symbol 名称。
      // 根据文件扩展名选择对应语言的声明匹配式，fallback 到宽松通用式。
      const ext = path.includes('.') ? path.slice(path.lastIndexOf('.') + 1).toLowerCase() : ''
      const declPattern =
        ext === 'py'
          ? /^(?:\s*)(?:async\s+)?(?:def|class)\s+(\w+)/
          : ['ts', 'tsx', 'js', 'jsx', 'mts', 'mjs', 'cjs', 'cts'].includes(ext)
            ? /^(?:export\s+)?(?:const|let|var|function|class|interface|type|async function)\s+(\w+)/
            : /(?:^|\s)(?:function|class|def|const|let|var|interface|type)\s+(\w+)/
      const candidates = lines
        .map((l, i) => {
          const m = l.match(declPattern)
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

    // context 只影响返回内容范围，不改变 symbolStartLine/symbolEndLine。
    const startLine = Math.max(1, range.startLine - context)
    const endLine = Math.min(lines.length, range.endLine + context)
    const extractedLines = lines.slice(startLine - 1, endLine)

    const symbolLineCount = range.endLine - range.startLine + 1
    const editRecommendation =
      symbolLineCount > 150
        ? symbolLineCount > 300
          ? `符号体共 ${symbolLineCount} 行，超过 300 行上限：禁止用 edit_symbol，改用 write_file overwrite=true 整体重建文件。`
          : `符号体共 ${symbolLineCount} 行（> 150 行），edit_symbol 成功率较低：建议改用 write_file overwrite=true 整体重建，或拆分后用 replace_lines 按行号替换。`
        : undefined

    return {
      path,
      symbol,
      startLine,
      endLine,
      symbolStartLine: range.startLine,
      symbolEndLine: range.endLine,
      lineCount: endLine - startLine + 1,
      content: extractedLines.join('\n'),
      ...(editRecommendation ? { editRecommendation } : {}),
    }
  },
}

/** 按符号名整体替换代码块。 */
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

    // 先读取当前文件内容，再定位符号当前范围；不依赖调用方提供行号。
    const readResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.readFile(path, undefined, undefined, 200000)
        )
      : ctx.workspace.readFile(path, undefined, undefined, 200000))

    // P0: 文件被截断时拒绝写入，避免覆盖残缺内容破坏完整文件。
    if (readResult.truncated) {
      throw new AppError(
        'VALIDATION',
        `edit_symbol 无法操作：文件 "${path}" 超过 200000 字符读取上限（共 ${readResult.totalLines} 行）。` +
          `请用 write_file 整体替换，或拆分文件后重试。`
      )
    }

    const lines = readResult.content.split('\n')
    const range = findSymbolRange(lines, symbol, path)

    if (!range) {
      throw new AppError(
        'NOT_FOUND',
        `符号 "${symbol}" 在文件 ${path} 中未找到。\n` +
          `提示：先用 read_symbol 或 find_symbols 确认符号名拼写。`
      )
    }

    const original = lines.slice(range.startLine - 1, range.endLine).join('\n')

    // P1-A: 括号平衡校验 —— 按文件扩展名选择对应语言策略，写入前检测 newContent 是否有明显语法缺失。
    const syntaxError = validateBracketBalance(newContent, path)
    if (syntaxError) {
      throw new AppError(
        'VALIDATION',
        `edit_symbol 拒绝写入：${syntaxError}。\n` +
          `请检查 newContent 是否完整（包含所有闭合括号），然后重试。`
      )
    }

    // dryRun 返回将替换的范围和原/新内容，不触发写授权。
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

    // 用定位到的符号范围重组完整文件内容。
    const before = lines.slice(0, range.startLine - 1)
    const after = lines.slice(range.endLine)
    const newFileContent = [...before, ...newContent.split('\n'), ...after].join('\n')
    // 真正写入前仍需工作区 mutation 授权。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd,
      operation: `替换符号 ${symbol}`,
      targetPath: path,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    // 覆盖写回完整文件，workspace 层负责记录文件变更。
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
      fileChanges: writeResult.change ? [writeResult.change] : [],
    }
  },
}

/** 语义符号编辑工具出口。 */
const codeSymbolTools = {
  read_symbol: readSymbol,
  edit_symbol: editSymbol,
}

export { codeSymbolTools }
