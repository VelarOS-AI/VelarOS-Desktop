import { MemoryConfig } from '@shared/constants/storage'
import type { JsonObject, MemoryRecord } from '@shared/types'

export interface MemoryChunk {
  index: number
  content: string
}

interface MemoryContentSection {
  heading: string | null
  body: string
  bodyLines: string[]
}

const INDEX_SOURCE_VERSION = 'memory-chunk-builder:v1'

const SECTION_STYLE_BY_HEADING = new Map<string, 'list' | 'text'>([
  ['任务', 'text'],
  ['工作区', 'text'],
  ['变更路径', 'list'],
  ['结构路径', 'list'],
  ['相关符号', 'list'],
  ['建议工具流', 'list'],
  ['验证记录', 'text'],
  ['结果', 'text'],
  ['最近已验证的编码会话', 'list'],
  ['高频关注路径', 'list'],
  ['偏好的验证命令', 'list'],
  ['偏好的工具流', 'list'],
  ['记住的符号', 'list'],
  ['最新结果', 'text'],
  ['最近已验证的实现路径', 'list'],
  ['最新变更路径', 'list'],
  ['任务关注路径', 'list'],
  ['任务验证命令', 'list'],
  ['任务偏好工具流', 'list'],
  ['任务符号', 'list'],
])

const CONTEXT_METADATA_LABELS = [
  ['workspaceRoot', '工作区'],
  ['projectName', '项目'],
  ['taskKey', '任务键'],
  ['task', '任务'],
  ['lastTask', '最近任务'],
  ['verificationStatus', '验证状态'],
] as const

function build(memory: MemoryRecord): MemoryChunk[] {
  const normalizedChunks = [buildOverviewChunk(memory), ...buildSectionChunks(memory)]
    .map((chunk) => chunk.trim())
    .filter((chunk) => !chunk.isBlank)
    .filter((chunk, index, chunks) => chunks.indexOf(chunk) === index)

  return normalizedChunks
    .filter((chunk) => chunk.length >= MemoryConfig.MIN_CHUNK_LENGTH)
    .map((content, index) => ({ index, content }))
}

function buildIndexSource(memory: MemoryRecord, chunks: MemoryChunk[] = build(memory)): string {
  const serializedChunks = chunks
    .map((chunk) => `# chunk ${chunk.index}\n${chunk.content}`)
    .join('\n\n---\n\n')

  return [INDEX_SOURCE_VERSION, `memory:${memory.id}`, serializedChunks]
    .filter((part) => !part.isBlank)
    .join('\n\n')
}

function buildOverviewChunk(memory: MemoryRecord): string {
  const preview = memory.summary.isBlank ? buildPreview(memory.content) : ''

  return [
    `记忆标题: ${memory.title.trim()}`,
    `记忆类型: ${memory.kind}`,
    memory.summary.isBlank ? '' : `摘要: ${memory.summary.trim().truncate(220)}`,
    preview.isBlank ? '' : `正文预览: ${preview}`,
    memory.source.isBlank ? '' : `来源: ${memory.source.trim()}`,
    memory.tags.isEmpty ? '' : `标签: ${memory.tags.join('、')}`,
    ...buildMetadataContextLines(memory.metadata),
  ]
    .filter((line) => !line.isBlank)
    .join('\n')
}

function buildSectionChunks(memory: MemoryRecord): string[] {
  const sections = parseContentSections(memory.content)
  if (sections.isEmpty) {
    return []
  }

  return sections.flatMap((section) => expandSection(memory, section))
}

function expandSection(memory: MemoryRecord, section: MemoryContentSection): string[] {
  const prefix = buildSectionPrefix(memory, section.heading)
  const maxBodyLength = Math.max(
    MemoryConfig.MIN_CHUNK_LENGTH,
    MemoryConfig.CHUNK_SIZE - prefix.length - '\n内容:\n'.length
  )

  if (section.body.isBlank) {
    return [prefix]
  }

  if (getSectionStyle(section) === 'list') {
    return splitListSection(section.bodyLines, maxBodyLength).map((body) =>
      `${prefix}\n内容:\n${body}`.trim()
    )
  }

  return splitNarrativeSection(section.body, maxBodyLength).map((body) =>
    `${prefix}\n内容:\n${body}`.trim()
  )
}

function buildSectionPrefix(memory: MemoryRecord, heading: string | null): string {
  return [
    `记忆标题: ${memory.title.trim()}`,
    `记忆类型: ${memory.kind}`,
    memory.summary.isBlank ? '' : `摘要: ${memory.summary.trim().truncate(180)}`,
    ...buildMetadataContextLines(memory.metadata),
    `区块: ${heading ?? '正文'}`,
  ]
    .filter((line) => !line.isBlank)
    .join('\n')
}

function buildMetadataContextLines(metadata: JsonObject): string[] {
  return CONTEXT_METADATA_LABELS.flatMap(([key, label]) => {
    const value = metadata[key]
    return typeof value === 'string' && !value.isBlank
      ? [`${label}: ${value.trim().truncate(180)}`]
      : []
  })
}

function parseContentSections(content: string): MemoryContentSection[] {
  return splitTopLevelSections(content)
    .map((section) => {
      const lines = section.split('\n').map((line) => line.trimEnd())
      const headingCandidate = normalizeHeading(lines.first ?? '')
      const bodyLines = headingCandidate ? lines.slice(1) : lines

      return {
        heading: headingCandidate,
        body: bodyLines.join('\n').trim(),
        bodyLines,
      }
    })
    .filter((section) => !section.body.isBlank || section.heading !== null)
}

function splitTopLevelSections(text: string): string[] {
  const sections: string[] = []
  const currentLines: string[] = []
  let inCodeFence = false

  const pushCurrentLines = (): void => {
    const content = currentLines.join('\n').trim()
    if (!content.isBlank) {
      sections.push(content)
    }
    currentLines.splice(0, currentLines.length)
  }

  for (const rawLine of text.replace(/\r\n/g, '\n').trim().split('\n')) {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()

    if (!inCodeFence && trimmed.isBlank) {
      pushCurrentLines()
      continue
    }

    currentLines.push(line)
    if (trimmed.startsWith('```')) {
      inCodeFence = !inCodeFence
    }
  }

  pushCurrentLines()
  return sections
}

function normalizeHeading(line: string): string | null {
  const normalized = line
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/[:：]\s*$/, '')

  if (!isLikelySectionHeading(normalized)) {
    return null
  }

  return normalized
}

function isLikelySectionHeading(line: string): boolean {
  if (line.isBlank) return false
  if (line.length > 48) return false
  if (/^[-*`>]/.test(line)) return false
  if (/^\d+[.)]\s/.test(line)) return false
  if (/[{};=<>]/.test(line)) return false
  if (isPathLikeLine(line)) return false
  return true
}

function getSectionStyle(section: MemoryContentSection): 'list' | 'text' {
  const heading = section.heading?.trim() ?? ''
  const knownStyle = SECTION_STYLE_BY_HEADING.get(heading)
  if (knownStyle) {
    return knownStyle
  }

  const meaningfulLines = section.bodyLines
    .map((line) => line.trim())
    .filter((line) => !line.isBlank)

  if (meaningfulLines.length >= 2 && meaningfulLines.every((line) => isStructuredListLine(line))) {
    return 'list'
  }

  return 'text'
}

function isStructuredListLine(line: string): boolean {
  if (line.isBlank) return false
  if (/^[-*]\s+/.test(line)) return true
  if (isPathLikeLine(line)) return true
  if (/^(?:bun|npm|pnpm|yarn|node|git|python|pytest|cargo|go|make)\b/.test(line)) return true
  if (line.length <= 100 && !/[。！？.!?]$/.test(line)) return true
  return false
}

function isPathLikeLine(line: string): boolean {
  const normalized = line.trim().replace(/^[-*]\s+/, '')
  if (normalized.isBlank) return false
  if (normalized.includes(' ')) return false
  if (!/[\\/]/.test(normalized)) return false

  return /(?:^|[\\/])[^\\/]+\.[A-Za-z0-9]{1,10}(?::\d+)?$/.test(normalized)
}

function splitListSection(lines: string[], maxLength: number): string[] {
  const normalizedLines = lines.map((line) => line.trim()).filter((line) => !line.isBlank)

  if (normalizedLines.isEmpty) {
    return []
  }

  const chunks: string[] = []
  let currentLines: string[] = []

  const pushCurrentLines = (): void => {
    const content = currentLines.join('\n').trim()
    if (!content.isBlank) {
      chunks.push(content)
    }
    currentLines = []
  }

  for (const line of normalizedLines) {
    if (line.length > maxLength) {
      pushCurrentLines()
      chunks.push(...splitNarrativeSection(line, maxLength, 0))
      continue
    }

    const candidate = [...currentLines, line].join('\n')
    if (!currentLines.isEmpty && candidate.length > maxLength) {
      pushCurrentLines()
    }

    currentLines.push(line)
  }

  pushCurrentLines()
  return chunks
}

function splitNarrativeSection(
  text: string,
  maxLength: number,
  overlap: number = Math.min(MemoryConfig.CHUNK_OVERLAP, Math.floor(maxLength / 5))
): string[] {
  const paragraphs = splitTopLevelSections(text)
  if (paragraphs.isEmpty) {
    return splitFragment(text, maxLength, overlap)
  }

  const chunks: string[] = []
  let current = ''

  const pushCurrent = (): void => {
    if (!current.isBlank) {
      chunks.push(current.trim())
    }
    current = ''
  }

  for (const paragraph of paragraphs) {
    const normalizedParagraph = paragraph.trim()
    if (normalizedParagraph.isBlank) continue

    if (normalizedParagraph.length > maxLength) {
      pushCurrent()
      chunks.push(...splitFragment(normalizedParagraph, maxLength, overlap))
      continue
    }

    const candidate = current.isBlank ? normalizedParagraph : `${current}\n\n${normalizedParagraph}`

    if (!current.isBlank && candidate.length > maxLength) {
      pushCurrent()
    }

    current = current.isBlank ? normalizedParagraph : `${current}\n\n${normalizedParagraph}`
  }

  pushCurrent()
  return chunks
}

function splitFragment(text: string, maxLength: number, overlap: number): string[] {
  const normalized = text.trim()
  if (normalized.isBlank) return []

  const chunks: string[] = []
  let start = 0

  while (start < normalized.length) {
    const tentativeEnd = Math.min(start + maxLength, normalized.length)
    const fragment = normalized.slice(start, tentativeEnd)
    const boundaryOffset =
      tentativeEnd >= normalized.length
        ? fragment.length
        : findBoundaryOffset(
            fragment,
            Math.min(MemoryConfig.MIN_BOUNDARY_OFFSET, Math.floor(maxLength / 3))
          )
    const safeEnd = start + boundaryOffset
    const content = normalized.slice(start, safeEnd).trim()

    if (content.length >= MemoryConfig.MIN_CHUNK_LENGTH || safeEnd >= normalized.length) {
      chunks.push(content)
    }

    if (safeEnd >= normalized.length) break
    start = Math.max(safeEnd - Math.min(overlap, Math.floor(maxLength / 3)), start + 1)
  }

  return chunks.filter((chunk) => !chunk.isBlank)
}

function findBoundaryOffset(fragment: string, minBoundaryOffset: number): number {
  const boundaries = ['\n\n', '\n', '。', '！', '？', '.', '!', '?', ';', '；']
  const candidates = boundaries
    .map((mark) => fragment.lastIndexOf(mark))
    .filter((offset) => offset >= minBoundaryOffset)

  if (candidates.isEmpty) return fragment.length
  return Math.max(...candidates) + 1
}

function buildPreview(content: string): string {
  return content.replace(/\s+/g, ' ').trim().truncate(160)
}

export const MemoryChunkBuilder = {
  build,
  buildIndexSource,
}
