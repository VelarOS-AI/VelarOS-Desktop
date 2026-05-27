import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
} from '@velaros/core/utils/ToolInputBounds'

import type { VelaTool } from './Types'
import { countOccurrences, isBinaryBuffer, readSystemTextFileBuffer, resolveSystemPathInput, truncateToChars } from './Files'

/**
 * 系统级无限制文件读取。
 *
 * 与 workspace read_file 不同，这里不做工作区根目录限制，
 * 可以读取用户有权限访问的任意文件，例如 /tmp、~/.config、其他项目目录等。
 * 支持行范围和字符上限裁剪，以及 hasMore/nextStartLine 分段续读。
 */
const readSystemFile: VelaTool<{
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '有界读取系统上的任意文本文件。',
    suitable: [
      '需要读取当前工作区之外的文本文件、日志、配置或命令输出落盘文件。',
      '需要按行范围或字符预算分页查看系统路径内容。',
    ],
    forbidden: [
      '不要用它替代 workspace 读文件；当前项目内文件优先用 workspace inspect 工具。',
      '不要读取二进制文件、目录或没有明确范围的大文件。',
    ],
    protocol: [
      '先确认目标路径来自用户、命令结果或可信上下文；再用 endLine 或 maxChars 做有界读取。',
      '返回 hasMore=true 时，用 nextStartLine 继续分页，不要假设已读完整文件。',
      '需要编辑同一文件时，先用本工具确认 oldText，再调用 edit_any_file。',
    ],
    usage: [
      '传 path，并提供 endLine 或 maxChars；startLine 只用于续读或局部定位。',
      '读取结果要保留 path、startLine、endLine、truncated、hasMore 和 nextStartLine。',
    ],
    examples: ['读取 /tmp/build.log 的前 120 行；或从 nextStartLine 继续读取命令截断日志。'],
    notes: [
      '本工具只读取文本内容；读取失败会按 NOT_FOUND、PERMISSION 或 VALIDATION 返回明确错误。',
    ],
  }),
  schema: z
    .object({
      path: z.string().min(1).describe(
        parameterDescription({
          description: '要读取的文本文件路径。',
          usage: ['支持绝对路径和 ~ 家目录展开；相对路径按用户家目录解析。'],
          notes: ['目录、二进制文件或无权限文件会返回错误。'],
        })
      ),
      startLine: optionalReadStartLine(
        parameterDescription({
          description: '可选起始行号。',
          usage: ['从 1 开始；用于续读或局部定位。'],
          notes: ['省略时从第 1 行开始。'],
        })
      ),
      endLine: optionalReadEndLine(
        parameterDescription({
          description: '可选结束行号。',
          usage: ['从 1 开始；用于限制读取范围。'],
          notes: ['不传 endLine 时必须传 maxChars。'],
        })
      ),
      maxChars: optionalReadMaxChars(
        200_000,
        parameterDescription({
          description: '最多返回的字符数。',
          usage: ['用于限制输出体积；读取完整大文件时传 200000。'],
          notes: ['不传 endLine 时必填。'],
        })
      ),
    })
    .superRefine(refineBoundedReadInput),
  permissions: ['fs:read'],
  capabilities: {
    effectKind: 'read',
    readScopes: ['any'],
    filesystem: { read: 'any', write: 'none' },
    canReadArbitrarySource: true,
    concurrency: 'safe',
    phaseHints: ['Discovery', 'Replay'],
    reason: 'unrestricted read-only file access',
  },
  isConcurrencySafe: () => true,
  execute: async ({ path, startLine, endLine, maxChars }) => {
    const resolvedPath = resolveSystemPathInput(path)
    const contentBuffer = await readSystemTextFileBuffer(resolvedPath)

    const fullContent = contentBuffer.toString('utf-8')
    const lines = fullContent.split(/\r?\n/)
    const totalLines = lines.length
    const safeStartLine = startLine ? Math.max(1, startLine) : 1
    const safeEndLine = endLine ? Math.min(totalLines, endLine) : totalLines

    if (safeStartLine > safeEndLine) {
      throw new AppError(
        'VALIDATION',
        `Invalid range: startLine (${safeStartLine}) > endLine (${safeEndLine})`
      )
    }

    const selectedLines = lines.slice(safeStartLine - 1, safeEndLine)
    const selectedContent = selectedLines.join('\n')
    const totalChars = selectedContent.length
    const effectiveMaxChars = maxChars ?? totalChars

    // 优先返回完整行；只有第一行本身超长时才截断单行。
    const truncation = truncateToChars(selectedLines, effectiveMaxChars)
    const content = totalChars > effectiveMaxChars ? truncation.content : selectedContent
    const returnedLineCount =
      totalChars > effectiveMaxChars ? truncation.lineCount : selectedLines.length
    const returnedEndLine = Math.max(safeStartLine, safeStartLine + returnedLineCount - 1)
    const hasMore = returnedEndLine < totalLines
    const nextStartLine = hasMore
      ? truncation.firstLineTruncated
        ? safeStartLine
        : returnedEndLine + 1
      : null

    return {
      path: resolvedPath,
      content,
      totalLines,
      startLine: safeStartLine,
      endLine: returnedEndLine,
      totalChars,
      returnedChars: content.length,
      truncated: content.length < totalChars,
      hasMore,
      remainingLines: hasMore ? Math.max(0, totalLines - returnedEndLine) : 0,
      nextStartLine,
    }
  },
}

const editSystemFile: VelaTool<{
  path: string
  oldText: string
  newText: string
  expectedReplacements?: number
  maxFileBytes?: number
}> = {
  description: toolDescription({
    categoryId: 'system-control',
    description: '对系统文本文件执行一次精确替换。',
    suitable: [
      '需要对工作区外的小型文本文件做一次精确替换。',
      '需要修改用户明确给出的绝对路径、~ 路径、临时文件或系统配置片段。',
    ],
    forbidden: [
      '不要用于项目代码的大范围修改；项目内文件优先使用 workspace-edit 事务工具。',
      '不要用于二进制文件、大文件、不确定命中次数或需要 diff/校验保护的复杂补丁。',
    ],
    protocol: [
      '先用 read_any_file 有界读取确认 oldText、路径和上下文。',
      '默认 expectedReplacements=1；多处替换必须显式给出 expectedReplacements。',
      '写入后需要确认时，用 read_any_file 有界复核目标片段。',
    ],
    usage: [
      '传 path、oldText、newText；可传 expectedReplacements 和 maxFileBytes 收紧风险。',
      '实际命中次数与 expectedReplacements 不一致时工具会拒绝写入。',
    ],
    examples: ['把 ~/.config/tool/config.json 中唯一一处旧字段名替换为新字段名。'],
    notes: [
      '本工具没有 workspace 事务和 revision 保护；写项目代码时应优先使用 workspace-edit。',
    ],
  }),
  schema: z.object({
    path: z.string().min(1).describe(
      parameterDescription({
        description: '要编辑的文本文件路径。',
        usage: ['支持绝对路径和 ~ 家目录展开。'],
        notes: ['项目代码优先使用 workspace-edit 事务工具。'],
      })
    ),
    oldText: z.string().min(1).max(50_000).describe(
      parameterDescription({
        description: '要精确匹配并替换的原文本。',
        usage: ['先用 read_any_file 确认上下文后再传入。'],
        notes: ['默认必须唯一命中。'],
      })
    ),
    newText: z.string().max(100_000).describe(
      parameterDescription({
        description: '替换后的文本。',
        usage: ['传空字符串可以删除 oldText。'],
        notes: ['不会自动格式化或校验文件。'],
      })
    ),
    expectedReplacements: z
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .default(1)
      .describe(
        parameterDescription({
          description: '期望替换次数。',
          usage: ['默认 1；多处替换时显式传入准确次数。'],
          notes: ['实际命中数不一致会拒绝写入。'],
        })
      ),
    maxFileBytes: z
      .number()
      .int()
      .positive()
      .max(2_000_000)
      .optional()
      .default(500_000)
      .describe(
        parameterDescription({
          description: '允许编辑的最大文件字节数。',
          usage: ['默认 500000，最大 2000000。'],
          notes: ['用于避免轻量替换工具误改大文件。'],
        })
      ),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: {
    effectKind: 'write',
    readScopes: ['any'],
    writeScopes: ['any'],
    filesystem: { read: 'any', write: 'any' },
    canReadArbitrarySource: true,
    canMutateWorkspace: true,
    concurrency: 'unsafe',
    phaseHints: ['Mutate'],
    reason: 'unrestricted lightweight exact text replacement',
  },
  isConcurrencySafe: () => false,
  execute: async ({ path, oldText, newText, expectedReplacements, maxFileBytes }) => {
    const resolvedPath = resolveSystemPathInput(path)
    const contentBuffer = await readSystemTextFileBuffer(resolvedPath)
    const expectedReplacementCount = expectedReplacements ?? 1
    const maxEditableBytes = maxFileBytes ?? 500_000

    if (contentBuffer.byteLength > maxEditableBytes) {
      throw new AppError(
        'VALIDATION',
        `File is too large for edit_any_file: ${contentBuffer.byteLength} bytes > ${maxEditableBytes} bytes`
      )
    }

    const fullContent = contentBuffer.toString('utf-8')
    const replacements = countOccurrences(fullContent, oldText)
    if (replacements === 0) {
      throw new AppError('NOT_FOUND', `oldText was not found in file: ${resolvedPath}`)
    }
    if (replacements !== expectedReplacementCount) {
      throw new AppError(
        'VALIDATION',
        `Expected ${expectedReplacementCount} replacement(s), found ${replacements} in file: ${resolvedPath}`
      )
    }

    const updatedContent = fullContent.split(oldText).join(newText)
    try {
      await writeFile(resolvedPath, updatedContent, 'utf-8')
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'EACCES') {
        throw new AppError('PERMISSION', `Permission denied writing file: ${resolvedPath}`)
      }
      throw err
    }

    return {
      path: resolvedPath,
      replacements,
      beforeBytes: contentBuffer.byteLength,
      afterBytes: Buffer.byteLength(updatedContent, 'utf-8'),
      changed: updatedContent !== fullContent,
    }
  },
}

/** 系统文件读取工具出口。 */
const systemFileTools = {
  read_any_file: readSystemFile,
  edit_any_file: editSystemFile,
}
export { systemFileTools }
