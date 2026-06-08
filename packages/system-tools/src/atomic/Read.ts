import { AppError } from '@velaros/core/error'

import { readSystemTextFileBuffer, resolveSystemPathInput, truncateToChars } from './Filesystem.js'

export interface AtomicReadInput {
  path: string
  startLine?: number
  endLine?: number
  maxChars?: number
}

export interface AtomicReadResult {
  path: string
  content: string
  totalLines: number
  startLine: number
  endLine: number
  totalChars: number
  returnedChars: number
  truncated: boolean
  hasMore: boolean
  remainingLines: number
  nextStartLine: number | null
}

export async function executeAtomicRead(input: AtomicReadInput): Promise<AtomicReadResult> {
  const resolvedPath = resolveSystemPathInput(input.path)
  const contentBuffer = await readSystemTextFileBuffer(resolvedPath)

  const fullContent = contentBuffer.toString('utf-8')
  const lines = fullContent.split(/\r?\n/)
  const totalLines = lines.length
  const safeStartLine = input.startLine ? Math.max(1, input.startLine) : 1
  const safeEndLine = input.endLine ? Math.min(totalLines, input.endLine) : totalLines

  if (safeStartLine > safeEndLine) {
    throw new AppError(
      'VALIDATION',
      `Invalid range: startLine (${safeStartLine}) > endLine (${safeEndLine})`
    )
  }

  const selectedLines = lines.slice(safeStartLine - 1, safeEndLine)
  const selectedContent = selectedLines.join('\n')
  const totalChars = selectedContent.length
  const effectiveMaxChars = input.maxChars ?? totalChars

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
}
