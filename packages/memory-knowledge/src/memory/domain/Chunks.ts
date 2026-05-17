import { MemoryConfig } from '@velaros/core/constants/storage'
import type { JsonObject, MemoryRecord } from '@velaros/core/types'

/** 可写入索引的一段记忆文本。 */
export interface MemoryChunk {
  index: number
  content: string
}

/** 从记忆正文中解析出的一级内容块。 */
interface MemoryContentSection {
  heading: Nullable<string>
  body: string
  bodyLines: string[]
}

/** hash 输入版本；修改分块策略时更新它，可强制旧记忆重建索引。 */
const INDEX_SOURCE_VERSION = 'memory-chunk-builder:v1'

/** 已知标题到分块风格的映射，列表型内容按行聚合，叙述型内容按段落切分。 */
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

/** 会被拼进 chunk 前缀的 metadata 字段，帮助向量搜索保留任务/工作区上下文。 */
const CONTEXT_METADATA_LABELS = [
  ['workspaceRoot', '工作区'],
  ['projectName', '项目'],
  ['taskKey', '任务键'],
  ['task', '任务'],
  ['lastTask', '最近任务'],
  ['verificationStatus', '验证状态'],
] as const

/**
 * 构建记忆 chunk。
 *
 * 执行流程：生成概览 chunk -> 按正文区块展开 chunk -> 去重/过滤过短内容 -> 重新编号。
 */
function build(memory: MemoryRecord): MemoryChunk[] {
  const normalizedChunks = [buildOverviewChunk(memory), ...buildSectionChunks(memory)]
    .map((chunk) => chunk.trim())
    .filter((chunk) => !chunk.isBlank)
    .filter((chunk, index, chunks) => chunks.indexOf(chunk) === index)

  return normalizedChunks
    .filter((chunk) => chunk.length >= MemoryConfig.MIN_CHUNK_LENGTH)
    .map((content, index) => ({ index, content }))
}

/** 构建参与 hash 的完整索引文本，用于判断记忆内容或分块策略是否变化。 */
function buildIndexSource(memory: MemoryRecord, chunks: MemoryChunk[] = build(memory)): string {
  const serializedChunks = chunks
    .map((chunk) => `# chunk ${chunk.index}\n${chunk.content}`)
    .join('\n\n---\n\n')

  return [INDEX_SOURCE_VERSION, `memory:${memory.id}`, serializedChunks]
    .filter((part) => !part.isBlank)
    .join('\n\n')
}

/** 构建总览 chunk，让标题、摘要、来源、标签等高价值信息一定进入向量索引。 */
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

/** 将正文解析为一级区块后逐段展开。 */
function buildSectionChunks(memory: MemoryRecord): string[] {
  const sections = parseContentSections(memory.content)
  if (sections.isEmpty) {
    return []
  }

  return sections.flatMap((section) => expandSection(memory, section))
}

/** 根据区块风格选择按列表或叙述文本切分，并给每个 chunk 加上统一上下文前缀。 */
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
    // 路径、命令、符号等列表内容天然是独立条目，按行拼装比按句子切更稳。
    return splitListSection(section.bodyLines, maxBodyLength).map((body) =>
      `${prefix}\n内容:\n${body}`.trim()
    )
  }

  // 普通叙述保留段落边界，过长时再降级到 fragment 切分。
  return splitNarrativeSection(section.body, maxBodyLength).map((body) =>
    `${prefix}\n内容:\n${body}`.trim()
  )
}

/** 构建每个正文 chunk 的上下文前缀。 */
function buildSectionPrefix(memory: MemoryRecord, heading: Nullable<string>): string {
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

/** 从 metadata 中抽取稳定上下文，避免纯正文 chunk 在搜索结果里失去归属感。 */
function buildMetadataContextLines(metadata: JsonObject): string[] {
  return CONTEXT_METADATA_LABELS.flatMap(([key, label]) => {
    const value = metadata[key]
    return typeof value === 'string' && !value.isBlank
      ? [`${label}: ${value.trim().truncate(180)}`]
      : []
  })
}

/** 把正文切成带标题的内容区块。 */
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
    .filter((section) => !section.body.isBlank || section.heading != null)
}

/** 按空行切一级区块，同时保护代码块内部空行不被误切。 */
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
      // markdown 代码围栏内的空行和标题样文本都应当作为正文保留。
      inCodeFence = !inCodeFence
    }
  }

  pushCurrentLines()
  return sections
}

/** 识别类似“标题:”或 markdown heading 的区块标题。 */
function normalizeHeading(line: string): Nullable<string> {
  const normalized = line
    .trim()
    .replace(/^#{1,6}\s+/, '')
    .replace(/[:：]\s*$/, '')

  if (!isLikelySectionHeading(normalized)) {
    return null
  }

  return normalized
}

/** 使用保守规则判断一行是否可能是标题，避免把路径、命令或代码误判成标题。 */
function isLikelySectionHeading(line: string): boolean {
  if (line.isBlank) return false
  if (line.length > 48) return false
  if (/^[-*`>]/.test(line)) return false
  if (/^\d+[.)]\s/.test(line)) return false
  if (/[{};=<>]/.test(line)) return false
  if (isPathLikeLine(line)) return false
  return true
}

/** 判断区块适合列表切分还是段落切分。 */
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
    // 未知标题但每行都像路径/命令/短条目时，也按列表处理。
    return 'list'
  }

  return 'text'
}

/** 判断一行是否像结构化列表项。 */
function isStructuredListLine(line: string): boolean {
  if (line.isBlank) return false
  if (/^[-*]\s+/.test(line)) return true
  if (isPathLikeLine(line)) return true
  if (/^(?:bun|npm|pnpm|yarn|node|git|python|pytest|cargo|go|make)\b/.test(line)) return true
  if (line.length <= 100 && !/[。！？.!?]$/.test(line)) return true
  return false
}

/** 判断文本是否像文件路径或带行号的路径。 */
function isPathLikeLine(line: string): boolean {
  const normalized = line.trim().replace(/^[-*]\s+/, '')
  if (normalized.isBlank) return false
  if (normalized.includes(' ')) return false
  if (!/[\\/]/.test(normalized)) return false

  return /(?:^|[\\/])[^\\/]+\.[A-Za-z0-9]{1,10}(?::\d+)?$/.test(normalized)
}

/** 按行聚合列表 chunk，超过长度时开启新 chunk。 */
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
      // 单行过长时也不能丢弃，改用叙述切分逻辑兜底。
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

/** 按段落聚合叙述文本，段落太长时再做字符级安全切分。 */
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
      // 超长段落无法整体放入 chunk，使用带 overlap 的 fragment 保留上下文连续性。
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

/** 字符级切分兜底，尽量在标点或换行处断开，并保留少量 overlap。 */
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
    // 下一段向前回退 overlap，减少切断句子后导致的语义丢失。
    start = Math.max(safeEnd - Math.min(overlap, Math.floor(maxLength / 3)), start + 1)
  }

  return chunks.filter((chunk) => !chunk.isBlank)
}

/** 从候选片段末尾向前寻找更自然的断点。 */
function findBoundaryOffset(fragment: string, minBoundaryOffset: number): number {
  const boundaries = ['\n\n', '\n', '。', '！', '？', '.', '!', '?', ';', '；']
  const candidates = boundaries
    .map((mark) => fragment.lastIndexOf(mark))
    .filter((offset) => offset >= minBoundaryOffset)

  if (candidates.isEmpty) return fragment.length
  return Math.max(...candidates) + 1
}

/** 当没有摘要时，从正文生成短预览。 */
function buildPreview(content: string): string {
  return content.replace(/\s+/g, ' ').trim().truncate(160)
}

export const MemoryChunks = {
  build,
  buildIndexSource,
}
export { MemoryChunks as MemoryChunkBuilder }
