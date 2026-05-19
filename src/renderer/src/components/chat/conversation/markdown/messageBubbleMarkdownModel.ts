import {
  isMarkdownTableDelimiterRow,
  isPotentialMarkdownTableRow,
  splitMarkdownLines,
  stripMarkdownLineEnding,
} from '@utils/markdown/streamingMarkdownFlush.utils'

export interface StreamingMarkdownChunk {
  key: string
  text: string
  isTail: boolean
}

interface StreamingMarkdownChunkSlice {
  start: number
  text: string
}

function readMarkdownFenceMarker(line: string): Nullable<{ marker: '`' | '~'; length: number }> {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})/)

  if (!match) {
    return null
  }

  const fence = match[1]
  return {
    marker: fence[0] === '~' ? '~' : '`',
    length: fence.length,
  }
}

export function hasOpenMarkdownFence(text: string): boolean {
  let fenceMarker: Nullable<'`' | '~'> = null
  let fenceLength = 0

  splitMarkdownLines(text).forEach((line) => {
    const fence = readMarkdownFenceMarker(line)
    if (!fence) {
      return
    }

    if (!fenceMarker) {
      fenceMarker = fence.marker
      fenceLength = fence.length
      return
    }

    if (fence.marker === fenceMarker && fence.length >= fenceLength) {
      fenceMarker = null
      fenceLength = 0
    }
  })

  return !!fenceMarker
}

export function endsWithMarkdownFenceLine(text: string): boolean {
  const lastLine = splitMarkdownLines(text.trimEnd()).last
  return isString(lastLine) && !!readMarkdownFenceMarker(lastLine)
}

function findTableStartLineIndex(lines: string[], index: number): number {
  if (
    isPotentialMarkdownTableRow(trimmedStringOrEmpty(lines[index])) &&
    isMarkdownTableDelimiterRow(trimmedStringOrEmpty(lines[index + 1]))
  ) {
    return index
  }

  if (
    index > 0 &&
    isMarkdownTableDelimiterRow(trimmedStringOrEmpty(lines[index])) &&
    isPotentialMarkdownTableRow(trimmedStringOrEmpty(lines[index - 1]))
  ) {
    return index - 1
  }

  return -1
}

export function splitStreamingMarkdownChunks(text: string): StreamingMarkdownChunk[] {
  const chunks: StreamingMarkdownChunkSlice[] = []
  const lines = splitMarkdownLines(text)
  let chunkStart = 0
  let offset = 0
  let fenceMarker: Nullable<'`' | '~'> = null
  let fenceLength = 0
  let tableStartOffset: Nullable<number> = null
  let tableLineCount = 0

  const pushChunk = (endOffset: number): void => {
    const chunk = text.slice(chunkStart, endOffset)

    if (!chunk.isBlank) {
      chunks.push({
        start: chunkStart,
        text: chunk,
      })
    }

    chunkStart = endOffset
  }

  const closeTableBeforeLine = (lineStartOffset: number): void => {
    if (!isPresent(tableStartOffset)) {
      return
    }

    if (tableStartOffset > chunkStart) {
      pushChunk(tableStartOffset)
    }
    if (lineStartOffset > chunkStart) {
      pushChunk(lineStartOffset)
    }
    tableStartOffset = null
    tableLineCount = 0
  }

  lines.forEach((line, index) => {
    const lineStartOffset = offset
    const strippedLine = stripMarkdownLineEnding(line).trim()

    const fence = readMarkdownFenceMarker(line)
    if (fence) {
      closeTableBeforeLine(lineStartOffset)

      if (!fenceMarker) {
        fenceMarker = fence.marker
        fenceLength = fence.length
      } else if (fence.marker === fenceMarker && fence.length >= fenceLength) {
        fenceMarker = null
        fenceLength = 0
      }
    }

    if (!fenceMarker) {
      if (!isPresent(tableStartOffset)) {
        const tableStartLineIndex = findTableStartLineIndex(lines, index)
        if (tableStartLineIndex >= 0) {
          tableStartOffset =
            lineStartOffset -
            lines.slice(tableStartLineIndex, index).reduce((total, entry) => total + entry.length, 0)
          tableLineCount = index - tableStartLineIndex + 1
        }
      } else if (isPotentialMarkdownTableRow(line) || isMarkdownTableDelimiterRow(line)) {
        tableLineCount += 1
      } else if (strippedLine.isEmpty) {
        if (tableLineCount >= 2) {
          closeTableBeforeLine(lineStartOffset)
        }
      } else if (tableLineCount >= 2) {
        closeTableBeforeLine(lineStartOffset)
      } else {
        tableStartOffset = null
        tableLineCount = 0
      }
    }

    offset += line.length

    if (!fenceMarker && line.trim().isBlank) {
      closeTableBeforeLine(offset)
      pushChunk(offset)
    }
  })

  if (chunkStart < text.length) {
    pushChunk(text.length)
  }

  return chunks.map((chunk, index) => ({
    key: `stream-md:${index}:${chunk.start}`,
    text: chunk.text,
    isTail: index === chunks.length - 1,
  }))
}
