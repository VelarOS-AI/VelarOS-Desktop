export interface StreamingMarkdownBlockBuffer {
  kind: 'table'
  text: string
  confirmed: boolean
}

interface StreamingMarkdownFlushArgs {
  pendingText: string
  blockBuffer: StreamingMarkdownBlockBuffer | null
  emittedTextTail: string
  forceRelease?: boolean
}

interface StreamingMarkdownFlushResult {
  emitText: string | null
  pendingText: string
  blockBuffer: StreamingMarkdownBlockBuffer | null
  waitingForBlock: boolean
}

const MAX_EMITTED_TEXT_TAIL_LENGTH = 512

function splitTextForTyping(text: string): [string, string] {
  const characters = Array.from(text)
  return [characters.slice(0, 1).join(''), characters.slice(1).join('')]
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

  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

export function isPotentialMarkdownTableRow(line: string): boolean {
  const trimmed = stripMarkdownLineEnding(line).trim()

  if (!trimmed.includes('|') || isMarkdownTableDelimiterRow(trimmed)) {
    return false
  }

  return splitTableCells(trimmed).some((cell) => cell.trim().length > 0)
}

export function containsMarkdownTable(text: string): boolean {
  const lines = splitMarkdownLines(text).map(stripMarkdownLineEnding)

  return lines.some(
    (line, index) =>
      isPotentialMarkdownTableRow(line) && isMarkdownTableDelimiterRow(lines[index + 1] ?? '')
  )
}

export function isCompleteMarkdownTableBlock(text: string): boolean {
  const lines = splitMarkdownLines(text)
    .map(stripMarkdownLineEnding)
    .map((line) => line.trim())

  while (lines[0]?.length === 0) {
    lines.shift()
  }

  while (lines[lines.length - 1]?.length === 0) {
    lines.pop()
  }

  if (lines.length < 2) {
    return false
  }

  const tableStartIndex = lines.findIndex(
    (line, index) =>
      isPotentialMarkdownTableRow(line) && isMarkdownTableDelimiterRow(lines[index + 1] ?? '')
  )

  if (tableStartIndex < 0) {
    return false
  }

  if (lines.slice(0, tableStartIndex).some((line) => line.length > 0)) {
    return false
  }

  for (let index = tableStartIndex + 2; index < lines.length; index += 1) {
    const line = lines[index]
    if (line.length === 0) {
      continue
    }

    if (!isPotentialMarkdownTableRow(line)) {
      return false
    }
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
      emitText: text.length > 0 ? text : null,
      pendingText: '',
      blockBuffer: null,
      waitingForBlock: false,
    }
  }

  const text = `${blockBuffer?.text ?? ''}${pendingText}`
  if (!text) {
    return {
      emitText: null,
      pendingText: '',
      blockBuffer: null,
      waitingForBlock: false,
    }
  }

  const [first, rest] = splitTextForTyping(text)
  return {
    emitText: first,
    pendingText: rest,
    blockBuffer: null,
    waitingForBlock: false,
  }
}
