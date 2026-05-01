export interface StreamingMarkdownBlockBuffer {
  kind: 'table'
  text: string
  confirmed: boolean
}

interface ParsedMarkdownLine {
  raw: string
  content: string
  start: number
  end: number
  hasLineEnding: boolean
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

function parseMarkdownLines(text: string): ParsedMarkdownLine[] {
  let offset = 0

  return splitMarkdownLines(text).map((raw) => {
    const start = offset
    const end = start + raw.length
    offset = end

    return {
      raw,
      content: stripMarkdownLineEnding(raw),
      start,
      end,
      hasLineEnding: /\n$/.test(raw),
    }
  })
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

function getCurrentLinePrefix(tail: string): string {
  const lineBreakIndex = tail.lastIndexOf('\n')
  return lineBreakIndex >= 0 ? tail.slice(lineBreakIndex + 1) : tail
}

function shouldStartMarkdownTableBuffer(emittedTextTail: string, pendingText: string): boolean {
  if (!pendingText) {
    return false
  }

  const currentLinePrefix = getCurrentLinePrefix(emittedTextTail)
  if (currentLinePrefix.trim().length > 0 || currentLinePrefix.length > 3) {
    return false
  }

  const preview = currentLinePrefix + pendingText
  if (/^ {0,3}\|/.test(preview)) {
    return true
  }

  const firstLine = splitMarkdownLines(preview)[0]
  return !!firstLine && /\n$/.test(firstLine) && isPotentialMarkdownTableRow(firstLine)
}

function releaseBufferedTextAsTyping(text: string): StreamingMarkdownFlushResult {
  const [first, rest] = splitTextForTyping(text)

  return {
    emitText: first,
    pendingText: rest,
    blockBuffer: null,
    waitingForBlock: false,
  }
}

function waitForTableBlock(text: string, confirmed: boolean): StreamingMarkdownFlushResult {
  return {
    emitText: null,
    pendingText: '',
    blockBuffer: {
      kind: 'table',
      text,
      confirmed,
    },
    waitingForBlock: true,
  }
}

function emitTableBlock(text: string, endOffset: number): StreamingMarkdownFlushResult {
  return {
    emitText: text.slice(0, endOffset),
    pendingText: text.slice(endOffset),
    blockBuffer: null,
    waitingForBlock: false,
  }
}

function consumeMarkdownTableBuffer(
  blockBuffer: StreamingMarkdownBlockBuffer,
  pendingText: string
): StreamingMarkdownFlushResult {
  const text = blockBuffer.text + pendingText
  if (!text) {
    return waitForTableBlock('', blockBuffer.confirmed)
  }

  const lines = parseMarkdownLines(text)
  const header = lines[0]

  if (!header || !isPotentialMarkdownTableRow(header.content)) {
    if (header && /^ {0,3}\|/.test(header.content) && !header.hasLineEnding) {
      return waitForTableBlock(text, false)
    }

    return releaseBufferedTextAsTyping(text)
  }

  const delimiter = lines[1]
  if (!delimiter) {
    return waitForTableBlock(text, false)
  }

  if (!isMarkdownTableDelimiterRow(delimiter.content)) {
    return !delimiter.hasLineEnding
      ? waitForTableBlock(text, false)
      : releaseBufferedTextAsTyping(text)
  }

  if (!delimiter.hasLineEnding && lines.length === 2) {
    return waitForTableBlock(text, true)
  }

  for (let index = 2; index < lines.length; index += 1) {
    const line = lines[index]
    const trimmed = line.content.trim()

    if (trimmed.length === 0) {
      return line.hasLineEnding ? emitTableBlock(text, line.end) : waitForTableBlock(text, true)
    }

    if (isPotentialMarkdownTableRow(line.content) || isMarkdownTableDelimiterRow(line.content)) {
      continue
    }

    return emitTableBlock(text, line.start)
  }

  return waitForTableBlock(text, true)
}

export function takeNextStreamingMarkdownFlush({
  pendingText,
  blockBuffer,
  emittedTextTail,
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

  if (blockBuffer) {
    return consumeMarkdownTableBuffer(blockBuffer, pendingText)
  }

  if (!pendingText) {
    return {
      emitText: null,
      pendingText: '',
      blockBuffer: null,
      waitingForBlock: false,
    }
  }

  if (shouldStartMarkdownTableBuffer(emittedTextTail, pendingText)) {
    return consumeMarkdownTableBuffer(
      {
        kind: 'table',
        text: '',
        confirmed: false,
      },
      pendingText
    )
  }

  const [first, rest] = splitTextForTyping(pendingText)
  return {
    emitText: first,
    pendingText: rest,
    blockBuffer: null,
    waitingForBlock: false,
  }
}
