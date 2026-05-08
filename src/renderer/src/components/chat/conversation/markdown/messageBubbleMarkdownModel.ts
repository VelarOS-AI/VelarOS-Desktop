import {
  splitMarkdownLines,
} from '@/utils/markdown/streamingMarkdownFlush.utils'

export interface StreamingMarkdownChunk {
  key: string
  text: string
  isTail: boolean
}

function readMarkdownFenceMarker(line: string): { marker: '`' | '~'; length: number } | null {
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
  let fenceMarker: '`' | '~' | null = null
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
  return typeof lastLine === 'string' && !!readMarkdownFenceMarker(lastLine)
}

export function splitStreamingMarkdownChunks(text: string): StreamingMarkdownChunk[] {
  const chunks: string[] = []
  let chunkStart = 0
  let offset = 0
  let fenceMarker: '`' | '~' | null = null
  let fenceLength = 0

  const pushChunk = (endOffset: number): void => {
    const chunk = text.slice(chunkStart, endOffset)

    if (!chunk.isBlank) {
      chunks.push(chunk)
    }

    chunkStart = endOffset
  }

  splitMarkdownLines(text).forEach((line) => {
    offset += line.length

    const fence = readMarkdownFenceMarker(line)
    if (fence) {
      if (!fenceMarker) {
        fenceMarker = fence.marker
        fenceLength = fence.length
      } else if (fence.marker === fenceMarker && fence.length >= fenceLength) {
        fenceMarker = null
        fenceLength = 0
      }
    }

    if (!fenceMarker && line.trim().isBlank) {
      pushChunk(offset)
    }
  })

  if (chunkStart < text.length) {
    pushChunk(text.length)
  }

  return chunks.map((chunk, index) => ({
    key: `stream-md:${index}:${chunk.length}`,
    text: chunk,
    isTail: index === chunks.length - 1,
  }))
}
