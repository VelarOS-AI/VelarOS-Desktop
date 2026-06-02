import { isMemoryKind } from '@velaros/core/constants/storage'
import { buildMemoryTemplateMetadata } from '@velaros/core/memory/memoryTemplateContract'
import type { JsonObject, MemoryKind, MemoryUpsertInput } from '@velaros/core/types'

import type { CuratedMemoryDraft, NormalizedMemoryCurationInput } from './Types'

const CurationMaxMemories = 6
const CurationMaxTitleChars = 96
const CurationMaxSummaryChars = 220
const CurationMaxContentChars = 1_900
const CurationSplitThresholdChars = 2_600

function normalizeJsonObject(value: unknown): JsonObject {
  return value && isObject(value) && !isArray(value) ? { ...value } : {}
}

function normalizeTags(values: string[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const tag = value.trim()
    const key = tag.toLowerCase()
    if (tag.isBlank || seen.has(key)) {
      continue
    }
    seen.add(key)
    result.push(tag)
  }
  return result
}

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`
}

function sanitizeMemoryContent(content: string): string {
  return content
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      '[redacted-private-key]'
    )
    .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[redacted-api-key]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, 'Bearer [redacted-token]')
    .replace(
      /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password|passwd)\s*[:=]\s*["']?[^"'\s,;，。]+/gi,
      '$1=[redacted]'
    )
}

function summarizeText(value: string): string {
  const normalized = value.replace(/\s+/g, ' ').trim()
  return normalized ? truncateText(normalized, CurationMaxSummaryChars) : '可长期复用的记忆。'
}

function mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
  const merged: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const normalized = value?.trim()
    const key = normalized?.toLowerCase()
    if (!normalized || !key || seen.has(key)) {
      continue
    }
    seen.add(key)
    merged.push(normalized)
    if (merged.length >= limit) {
      break
    }
  }
  return merged
}

function compressContent(content: string, maxLength: number): string {
  const normalizedLines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => !line.isBlank)
  const compacted =
    mergeUniqueStrings(normalizedLines, 80).join('\n') || content.replace(/\s+/g, ' ').trim()
  return truncateText(compacted, maxLength)
}

function splitOversizedBlock(block: string, maxLength: number): string[] {
  const chunks: string[] = []
  for (let index = 0; index < block.length; index += maxLength) {
    chunks.push(block.slice(index, index + maxLength).trim())
  }
  return chunks
}

function splitContentIntoBoundedChunks(content: string, maxLength: number): string[] {
  const blocks = content
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => !block.isBlank)
    .flatMap((block) => (block.length > maxLength ? splitOversizedBlock(block, maxLength) : [block]))
  const chunks: string[] = []
  let current = ''
  for (const block of blocks) {
    const next = current ? `${current}\n\n${block}` : block
    if (next.length <= maxLength) {
      current = next
      continue
    }
    if (!current.isBlank) {
      chunks.push(current)
    }
    current = block
  }
  if (!current.isBlank) {
    chunks.push(current)
  }
  return !chunks.isEmpty ? chunks : [truncateText(content, maxLength)]
}

function extractBoundaryLabel(chunk: string, index: number): string {
  const heading = chunk
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => !line.isBlank)
  return heading ? truncateText(heading, 80) : `part-${index + 1}`
}

function splitLongDraft(draft: CuratedMemoryDraft): CuratedMemoryDraft[] {
  const chunks = splitContentIntoBoundedChunks(draft.content, CurationMaxContentChars)
  const total = Math.min(chunks.length, CurationMaxMemories)
  return chunks.slice(0, CurationMaxMemories).map((chunk, index) => {
    const boundary = extractBoundaryLabel(chunk, index)
    return {
      ...draft,
      title: truncateText(`${draft.title}（${index + 1}/${total}）`, CurationMaxTitleChars),
      summary: truncateText(`${draft.summary || draft.title}：${boundary}`, CurationMaxSummaryChars),
      content: compressContent(chunk, CurationMaxContentChars),
      metadata: {
        ...draft.metadata,
        boundary,
      },
    }
  })
}

function normalizeMemoryCurationInput(input: MemoryUpsertInput): NormalizedMemoryCurationInput {
  const title = input.title.trim()
  const content = sanitizeMemoryContent(input.content.trim())
  const kind: MemoryKind = isMemoryKind(input.kind) ? input.kind : 'session'
  const source = input.source?.trim() ?? ''
  const tags = normalizeTags(input.tags ?? [])

  if (title.isBlank) {
    throw new Error('记忆标题不能为空')
  }

  if (content.isBlank) {
    throw new Error('记忆内容不能为空')
  }

  return {
    id: input.id?.trim() || undefined,
    kind,
    title,
    summary: input.summary?.trim() ?? '',
    content,
    source,
    tags,
    metadata: buildMemoryTemplateMetadata({
      metadata: normalizeJsonObject(input.metadata),
      kind,
      title,
      content,
      source,
      tags,
    }),
  }
}

function buildDeterministicMemoryDrafts(
  input: NormalizedMemoryCurationInput,
  allowSplit: boolean
): CuratedMemoryDraft[] {
  const draft: CuratedMemoryDraft = {
    kind: input.kind,
    title: input.title,
    summary: input.summary || summarizeText(input.content),
    content: input.content,
    source: input.source,
    tags: input.tags,
    metadata: input.metadata,
  }

  if (allowSplit && input.content.length > CurationSplitThresholdChars) {
    return splitLongDraft(draft)
  }

  return [
    {
      ...draft,
      content: compressContent(draft.content, CurationMaxContentChars),
    },
  ]
}

export {
  buildDeterministicMemoryDrafts,
  CurationMaxContentChars,
  CurationMaxMemories,
  CurationMaxSummaryChars,
  CurationMaxTitleChars,
  CurationSplitThresholdChars,
  normalizeMemoryCurationInput,
}
