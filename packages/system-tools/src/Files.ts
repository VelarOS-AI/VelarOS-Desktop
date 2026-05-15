import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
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
  description:
    '读取系统上任意文件，不受工作区根目录限制。' +
    '当目标文件在当前工作区之外时使用：例如 /tmp 日志、~/.config 配置、' +
    'run_command 截断返回的 logPath，以及用户提到的任意绝对路径。' +
    '支持 ~ 展开和绝对路径。' +
    '必须显式传入 endLine 或 maxChars 来限制返回范围。' +
    '返回 hasMore=true 时，用 nextStartLine 继续读取。' +
    '如果要一次读取整个文件，传 maxChars: 200000。',
  schema: z
    .object({
      path: z
        .string()
        .min(1)
        .describe('要读取的文件路径，支持绝对路径和 ~ 家目录展开'),
      startLine: optionalReadStartLine('可选的起始行号，从 1 开始'),
      endLine: optionalReadEndLine(
        '可选的结束行号，从 1 开始；不传时必须改为传 maxChars'
      ),
      maxChars: optionalReadMaxChars(
        200_000,
        '行号裁剪后最多返回多少字符；不传 endLine 时必填'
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
    // 展开 ~ 并解析成绝对路径。
    const normalizedPath = platformCompatibility.normalizeUserPathInput(path, homedir())
    const resolvedPath = isAbsolute(normalizedPath)
      ? resolve(normalizedPath)
      : resolve(homedir(), normalizedPath)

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

    // 二进制文件无法作为文本展示，拒绝并提示改用专用工具。
    const isBinary = isBinaryBuffer(contentBuffer)
    if (isBinary) {
      throw new AppError(
        'VALIDATION',
        `File appears to be binary and cannot be read as text: ${resolvedPath}`
      )
    }

    const fullContent = contentBuffer.toString('utf-8')
    const lines = fullContent.split(/\r?\n/)
    const totalLines = lines.length
    const safeStartLine = startLine ? Math.max(1, startLine) : 1
    const safeEndLine = endLine ? Math.min(totalLines, endLine) : totalLines

    if (safeStartLine > safeEndLine) {
      throw new AppError('VALIDATION', `Invalid range: startLine (${safeStartLine}) > endLine (${safeEndLine})`)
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
    const separatorChars = outputLines.length > 0 ? 1 : 0
    const nextChars = usedChars + separatorChars + line.length

    if (nextChars > maxChars) {
      if (!outputLines.length) {
        return { content: line.slice(0, maxChars), lineCount: 1, firstLineTruncated: true }
      }
      return { content: outputLines.join('\n'), lineCount: outputLines.length, firstLineTruncated: false }
    }

    outputLines.push(line)
    usedChars = nextChars
  }

  return { content: outputLines.join('\n'), lineCount: outputLines.length, firstLineTruncated: false }
}

/** 系统文件读取工具出口。 */
const systemFileTools = {
  read_any_file: readSystemFile,
}

export { systemFileTools }
