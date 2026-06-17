export interface StreamingMarkdownBlockBuffer {
  kind: 'table'
  text: string
  confirmed: boolean
}

interface StreamingMarkdownFlushArgs {
  pendingText: string
  blockBuffer: Nullable<StreamingMarkdownBlockBuffer>
  emittedTextTail: string
  forceRelease?: boolean
}

interface StreamingMarkdownFlushResult {
  emitText: Nullable<string>
  pendingText: string
  blockBuffer: Nullable<StreamingMarkdownBlockBuffer>
  waitingForBlock: boolean
}

const MAX_EMITTED_TEXT_TAIL_LENGTH = 512

/**
 * 结构化 Markdown 渐进释放时的标量数量：积压少时保持细粒度；
 * 积压大时加大步长，减少富文本渲染器全量重解析次数（长回复卡顿的主要来源）。
 */
export function resolveStreamingFlushChunkSize(backlogScalars: number): number {
  if (backlogScalars <= 96) return 1
  if (backlogScalars <= 768) return Math.min(24, backlogScalars)
  if (backlogScalars <= 6144) return Math.min(96, backlogScalars)
  if (backlogScalars <= 24_000) return Math.min(256, backlogScalars)
  return Math.min(512, backlogScalars)
}

export function resolvePlainTextStreamingFlushChunkSize(backlogScalars: number): number {
  if (backlogScalars <= 96) return 1
  if (backlogScalars <= 512) return Math.min(4, backlogScalars)
  if (backlogScalars <= 2048) return Math.min(12, backlogScalars)
  if (backlogScalars <= 8192) return Math.min(32, backlogScalars)
  return Math.min(64, backlogScalars)
}

function splitTextForStreamingFlush(text: string): [string, string] {
  const scalars = Array.from(text)
  const backlog = scalars.length
  if (backlog === 0) return ['', '']

  const take = Math.min(resolveStreamingFlushChunkSize(backlog), backlog)
  return [scalars.slice(0, take).join(''), scalars.slice(take).join('')]
}

function splitPlainTextForStreamingFlush(text: string): [string, string] {
  const scalars = Array.from(text)
  const backlog = scalars.length
  if (backlog === 0) return ['', '']

  const take = Math.min(resolvePlainTextStreamingFlushChunkSize(backlog), backlog)
  return [scalars.slice(0, take).join(''), scalars.slice(take).join('')]
}

function hasLeadingPipeMarkdownLine(text: string): boolean {
  return splitMarkdownLines(text).some((line) =>
    stripMarkdownLineEnding(line).trimStart().startsWith('|')
  )
}

function hasMarkdownFenceLine(text: string): boolean {
  return /(^|\n)[ \t]{0,3}(`{3,}|~{3,})/u.test(text)
}

function shouldUseProgressiveMarkdownFlush(text: string): boolean {
  return (
    containsMarkdownTable(text) || hasLeadingPipeMarkdownLine(text) || hasMarkdownFenceLine(text)
  )
}

export function appendStreamingMarkdownTextTail(tail: string, text: string): string {
  const next = tail + text
  return next.length <= MAX_EMITTED_TEXT_TAIL_LENGTH
    ? next
    : next.slice(next.length - MAX_EMITTED_TEXT_TAIL_LENGTH)
}

export function splitMarkdownLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+/g) ?? []
}

export function stripMarkdownLineEnding(line: string): string {
  return line.replace(/\r?\n$/, '')
}

function splitTableCells(line: string): string[] {
  const trimmed = stripMarkdownLineEnding(line).trim()
  return trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|')
}

export function isMarkdownTableDelimiterRow(line: string): boolean {
  const cells = splitTableCells(line)

  return !cells.isEmpty && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

export function isPotentialMarkdownTableRow(line: string): boolean {
  const trimmed = stripMarkdownLineEnding(line).trim()

  if (!trimmed.includes('|') || isMarkdownTableDelimiterRow(trimmed)) return false

  return splitTableCells(trimmed).some((cell) => !cell.trim().isEmpty)
}

export function containsMarkdownTable(text: string): boolean {
  const lines = splitMarkdownLines(text).map(stripMarkdownLineEnding)

  return lines.some(
    (line, index) =>
      isPotentialMarkdownTableRow(line) &&
      isMarkdownTableDelimiterRow(trimmedStringOrEmpty(lines[index + 1]))
  )
}

export function isCompleteMarkdownTableBlock(text: string): boolean {
  const lines = splitMarkdownLines(text)
    .map(stripMarkdownLineEnding)
    .map((line) => line.trim())

  while (lines[0].isEmpty) {
    lines.shift()
  }

  while (lines[lines.length - 1].isEmpty) {
    lines.pop()
  }

  if (lines.length < 2) return false

  const tableStartIndex = lines.findIndex(
    (line, index) =>
      isPotentialMarkdownTableRow(line) &&
      isMarkdownTableDelimiterRow(trimmedStringOrEmpty(lines[index + 1]))
  )

  if (tableStartIndex < 0) return false

  if (lines.slice(0, tableStartIndex).some((line) => !line.isEmpty)) return false

  for (let index = tableStartIndex + 2; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.isEmpty) {
      continue
    }

    if (!isPotentialMarkdownTableRow(line)) return false
  }

  return true
}

export function takeNextStreamingMarkdownFlush({
  pendingText,
  blockBuffer,
  emittedTextTail: _emittedTextTail,
  forceRelease = false,
}: StreamingMarkdownFlushArgs): StreamingMarkdownFlushResult {
  if (forceRelease) {
    const text = `${blockBuffer?.text ?? ''}${pendingText}`
    return {
      emitText: !text.isEmpty ? text : null,
      pendingText: '',
      blockBuffer: null,
      waitingForBlock: false,
    }
  }

  const text = `${blockBuffer?.text ?? ''}${pendingText}`
  if (!text)
    return {
      emitText: null,
      pendingText: '',
      blockBuffer: null,
      waitingForBlock: false,
    }

  if (!shouldUseProgressiveMarkdownFlush(text)) {
    const [first, rest] = splitPlainTextForStreamingFlush(text)
    return {
      emitText: first,
      pendingText: rest,
      blockBuffer: null,
      waitingForBlock: false,
    }
  }

  const [first, rest] = splitTextForStreamingFlush(text)
  return {
    emitText: first,
    pendingText: rest,
    blockBuffer: null,
    waitingForBlock: false,
  }
}
