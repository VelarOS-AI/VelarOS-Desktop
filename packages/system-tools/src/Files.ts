import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { structureToolDescriptionForModel as toolDescription } from '@velaros/core/utils/ToolDescription'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
} from '@velaros/core/utils/ToolInputBounds'

import type { VelaTool } from './Types'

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
    description:
      '读取系统上任意文件，不受工作区根目录限制。' +
      '当目标文件在当前工作区之外时使用：例如 /tmp 日志、~/.config 配置、' +
      'run_command 截断返回的 logPath，以及用户提到的任意绝对路径。' +
      '支持 ~ 展开和绝对路径。' +
      '必须显式传入 endLine 或 maxChars 来限制返回范围。' +
      '返回 hasMore=true 时，用 nextStartLine 继续读取。' +
      '如果要一次读取整个文件，传 maxChars: 200000。',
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
  }),
  schema: z
    .object({
      path: z.string().min(1).describe('要读取的文件路径，支持绝对路径和 ~ 家目录展开'),
      startLine: optionalReadStartLine('可选的起始行号，从 1 开始'),
      endLine: optionalReadEndLine('可选的结束行号，从 1 开始；不传时必须改为传 maxChars'),
      maxChars: optionalReadMaxChars(200_000, '行号裁剪后最多返回多少字符；不传 endLine 时必填'),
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
    description:
      '轻量编辑系统上的任意文本文件，不受工作区根目录限制。' +
      '只做精确 oldText 到 newText 替换，不提供 workspace 事务、diff 队列或自动校验。' +
      '适合修改工作区外配置、临时日志旁的辅助文件、run_command 生成的文件，或用户明确给出的绝对路径。' +
      '修改项目代码时优先使用 workspace-edit 工具；需要复杂补丁、跨文件编辑或 revision 保护时不要用本工具。',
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
  }),
  schema: z.object({
    path: z.string().min(1).describe('要编辑的文件路径，支持绝对路径和 ~ 家目录展开'),
    oldText: z.string().min(1).max(50_000).describe('要精确匹配并替换的原文本；默认必须唯一命中'),
    newText: z.string().max(100_000).describe('替换后的新文本，可以为空字符串'),
    expectedReplacements: z
      .number()
      .int()
      .positive()
      .max(100)
      .optional()
      .default(1)
      .describe('期望替换次数，默认 1；实际命中数不一致时拒绝写入'),
    maxFileBytes: z
      .number()
      .int()
      .positive()
      .max(2_000_000)
      .optional()
      .default(500_000)
      .describe('允许编辑的最大文件字节数，避免轻量工具误改大文件'),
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

function resolveSystemPathInput(path: string): string {
  const normalizedPath = platformCompatibility.normalizeUserPathInput(path, homedir())
  return isAbsolute(normalizedPath) ? resolve(normalizedPath) : resolve(homedir(), normalizedPath)
}

async function readSystemTextFileBuffer(resolvedPath: string): Promise<Buffer> {
  let contentBuffer: Buffer
  try {
    contentBuffer = await readFile(resolvedPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      throw new AppError('NOT_FOUND', `File not found: ${resolvedPath}`)
    }
    if (code === 'EACCES') {
      throw new AppError('PERMISSION', `Permission denied reading file: ${resolvedPath}`)
    }
    if (code === 'EISDIR') {
      throw new AppError('VALIDATION', `Path is a directory, not a file: ${resolvedPath}`)
    }
    throw err
  }

  if (isBinaryBuffer(contentBuffer)) {
    throw new AppError(
      'VALIDATION',
      `File appears to be binary and cannot be read as text: ${resolvedPath}`
    )
  }

  return contentBuffer
}

function countOccurrences(value: string, needle: string): number {
  let count = 0
  let index = 0

  while (true) {
    const foundIndex = value.indexOf(needle, index)
    if (foundIndex === -1) {
      return count
    }

    count += 1
    index = foundIndex + needle.length
  }
}

/** 简单二进制检测：前 8KB 内含有 NULL 字节则视为二进制。 */
function isBinaryBuffer(buf: Buffer): boolean {
  const checkLength = Math.min(buf.length, 8192)
  for (let i = 0; i < checkLength; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

/** 按字符上限裁剪行列表，优先保整行。 */
function truncateToChars(
  lines: string[],
  maxChars: number
): { content: string; lineCount: number; firstLineTruncated: boolean } {
  const outputLines: string[] = []
  let usedChars = 0

  for (const line of lines) {
    const separatorChars = !outputLines.isEmpty ? 1 : 0
    const nextChars = usedChars + separatorChars + line.length

    if (nextChars > maxChars) {
      if (outputLines.isEmpty) {
        return { content: line.slice(0, maxChars), lineCount: 1, firstLineTruncated: true }
      }
      return {
        content: outputLines.join('\n'),
        lineCount: outputLines.length,
        firstLineTruncated: false,
      }
    }

    outputLines.push(line)
    usedChars = nextChars
  }

  return {
    content: outputLines.join('\n'),
    lineCount: outputLines.length,
    firstLineTruncated: false,
  }
}

/** 系统文件读取工具出口。 */
const systemFileTools = {
  read_any_file: readSystemFile,
  edit_any_file: editSystemFile,
}

export { systemFileTools }
