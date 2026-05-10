import { z } from 'zod'
import { AppError } from '@shared/error'
import type { VelaTool } from '../../ToolTypes'
import { buildWorkspaceMutationSkippedResult } from './CodeEditToolHelpers'
import { fuzzyFindBlock, similarity } from './FuzzyPatchHelper'

/** 用相似度匹配定位并替换代码块。 */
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

    // 读取整文件，在本地做窗口匹配；不依赖行号或精确 oldText。
    const readResult = await (cwd
      ? ctx.workspace.runInDirectory(cwd, () =>
          ctx.workspace.readFile(path, undefined, undefined, 200000)
        )
      : ctx.workspace.readFile(path, undefined, undefined, 200000))

    // P0: 文件被截断时拒绝写回，避免写入残缺内容覆盖完整文件。
    if (readResult.truncated) {
      throw new AppError(
        'VALIDATION',
        `fuzzy_patch 无法操作：文件 "${path}" 超过 200000 字符读取上限（共 ${readResult.totalLines} 行）。` +
          `请用 write_file 整体替换，或拆分文件后重试。`
      )
    }

    const fileLines = readResult.content.split('\n')
    const searchLines = search.split('\n')
    const match = fuzzyFindBlock(fileLines, searchLines, minScore)

    if (!match) {
      // 找不到整块时，返回与首行最像的候选行，帮助模型调整 search 或 minScore。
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

    // dryRun 返回命中的真实内容和相似度，方便写前人工/模型确认。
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

    // 用匹配窗口替换文件内容。
    const before = fileLines.slice(0, match.startIdx)
    const after = fileLines.slice(match.endIdx + 1)
    const newContent = [...before, ...replace.split('\n'), ...after].join('\n')
    // fuzzy patch 写入前同样需要 workspace mutation 授权。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd,
      operation: '模糊替换代码块',
      targetPath: path,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    // 覆盖写回完整文件。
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
      fileChanges: writeResult.change ? [writeResult.change] : [],
    }
  },
}

/** fuzzy patch 工具出口。 */
const fuzzyPatchTools = {
  fuzzy_patch: fuzzyPatch,
}

export { fuzzyPatchTools }
