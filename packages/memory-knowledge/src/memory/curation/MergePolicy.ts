import type { JsonObject, MemoryRecord, MemorySearchResult, MemoryUpsertInput } from '@velaros/core/types'

interface MemoryMergeDecision {
  existing: MemoryRecord
  reason: string
  confidence: number
}

type MemoryMergeCandidate = MemorySearchResult

interface MemoryMergeBuildOptions {
  now?: () => number
}

interface MemoryScope {
  workspaceRoot?: string
  taskKey?: string
}

const AutoMergeCandidateLimit = 8
const AutoMergeConfidenceThreshold = 0.82
const CurationMergedContentMaxChars = 2_400

function normalizeJsonObject(value: unknown): JsonObject {
  return value && isObject(value) && !isArray(value) ? { ...value } : {}
}

function readString(value: unknown, fallback: string): string {
  return isString(value) ? value.trim() : fallback
}

function truncateText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

function normalizeMemoryMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeMemoryKeyText(value: string): string {
  return normalizeMemoryMatchText(value).replace(/\s+/g, '')
}

function mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
  const merged: string[] = []
  const seen = new Set<string>()

  for (const value of values) {
    const normalizedValue = value?.trim()
    if (!normalizedValue) {
      continue
    }

    const key = normalizeMemoryMatchText(normalizedValue)
    if (seen.has(key)) {
      continue
    }

    seen.add(key)
    merged.push(normalizedValue)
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
  const uniqueLines = mergeUniqueStrings(normalizedLines, 80)
  const compacted = !uniqueLines.isEmpty ? uniqueLines.join('\n') : content.replace(/\s+/g, ' ').trim()

  return truncateText(compacted, maxLength)
}

function buildMemorySearchQuery(
  input: Pick<MemoryUpsertInput, 'title' | 'summary' | 'tags' | 'content'>
): string {
  return [input.title, input.summary, input.tags?.join(' '), input.content.slice(0, 900)]
    .filter((part): part is string => !!part && !part.isBlank)
    .join('\n')
    .slice(0, 1_200)
}

function extractMemoryScope(input: Pick<MemoryUpsertInput, 'metadata'>): MemoryScope {
  const metadata = normalizeJsonObject(input.metadata)
  const workspaceRoot = readString(metadata.workspaceRoot, '')
  const taskKey = readString(metadata.taskKey, '')

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

function extractMemoryTokens(value: string): Set<string> {
  const tokens = new Set<string>()
  const words = normalizeMemoryMatchText(value).match(/[\p{L}\p{N}]+/gu) ?? []

  for (const word of words) {
    const hanChars = word.match(/\p{Script=Han}/gu) ?? []
    if (hanChars.length === 1) {
      tokens.add(hanChars[0])
    }
    for (let index = 0; index < hanChars.length - 1; index += 1) {
      tokens.add(`${hanChars[index]}${hanChars[index + 1]}`)
    }

    const nonHan = word.replace(/\p{Script=Han}/gu, '')
    if (nonHan.length >= 2) {
      tokens.add(nonHan)
    } else if (hanChars.isEmpty && word.length >= 2) {
      tokens.add(word)
    }
  }

  return tokens
}

function calculateOverlapScore(left: string, right: string): number {
  const leftTokens = extractMemoryTokens(left)
  const rightTokens = extractMemoryTokens(right)
  if (!leftTokens.size || !rightTokens.size) {
    return 0
  }

  let intersection = 0
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      intersection += 1
    }
  }

  return intersection / Math.min(leftTokens.size, rightTokens.size)
}

function calculateTagOverlapScore(leftTags: string[] = [], rightTags: string[] = []): number {
  const left = new Set(leftTags.map((tag) => normalizeMemoryMatchText(tag)).filter(Boolean))
  const right = new Set(rightTags.map((tag) => normalizeMemoryMatchText(tag)).filter(Boolean))
  if (!left.size || !right.size) {
    return 0
  }

  let intersection = 0
  for (const tag of left) {
    if (right.has(tag)) {
      intersection += 1
    }
  }

  return intersection / Math.min(left.size, right.size)
}

function containsComparableText(left: string, right: string): boolean {
  const normalizedLeft = normalizeMemoryKeyText(left)
  const normalizedRight = normalizeMemoryKeyText(right)
  if (normalizedLeft.length < 16 || normalizedRight.length < 16) {
    return false
  }

  return normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)
}

function scoreMemoryMergeCandidate(
  input: Pick<MemoryUpsertInput, 'title' | 'summary' | 'content' | 'tags'>,
  candidate: MemorySearchResult
): { confidence: number; reason: string } {
  const inputTitle = normalizeMemoryMatchText(input.title)
  const candidateTitle = normalizeMemoryMatchText(candidate.title)

  if (inputTitle && candidateTitle && inputTitle === candidateTitle) {
    return { confidence: 1, reason: 'title-exact' }
  }

  const titleOverlap = calculateOverlapScore(input.title, candidate.title)
  const topicOverlap = calculateOverlapScore(
    [input.title, input.summary ?? ''].join('\n'),
    [candidate.title, candidate.summary].join('\n')
  )
  const bodyOverlap = calculateOverlapScore(
    input.content,
    [candidate.summary, candidate.content].join('\n')
  )
  const tagOverlap = calculateTagOverlapScore(input.tags, candidate.tags)

  if (containsComparableText(input.content, candidate.content)) {
    return { confidence: 0.9, reason: 'content-contained' }
  }

  if (titleOverlap >= 0.82 && candidate.score >= 0.45) {
    return { confidence: 0.92, reason: 'title-overlap' }
  }

  const lexicalOverlap = Math.max(titleOverlap, topicOverlap, bodyOverlap * 0.75)
  return {
    confidence: candidate.score * 0.58 + lexicalOverlap * 0.32 + tagOverlap * 0.1,
    reason:
      tagOverlap > 0 && lexicalOverlap >= 0.45
        ? 'search-and-tag-overlap'
        : 'search-and-text-overlap',
  }
}

function findAutoMergeCandidate(
  input: Pick<MemoryUpsertInput, 'kind' | 'title' | 'summary' | 'content' | 'tags'>,
  candidates: MemorySearchResult[]
): Nullable<MemoryMergeDecision> {
  const scored = candidates
    .filter((candidate) => candidate.kind === input.kind)
    .map((candidate) => ({
      candidate,
      ...scoreMemoryMergeCandidate(input, candidate),
    }))
    .sort((left, right) => right.confidence - left.confidence)

  const best = scored[0]
  if (!best || best.confidence < AutoMergeConfidenceThreshold) {
    return null
  }

  return {
    existing: best.candidate,
    reason: best.reason,
    confidence: best.confidence,
  }
}

function mergeMemorySummary(existingSummary: string, incomingSummary = ''): string {
  const existing = existingSummary.trim()
  const incoming = incomingSummary.trim()
  if (!existing) {
    return incoming
  }
  if (!incoming) {
    return existing
  }

  const existingKey = normalizeMemoryKeyText(existing)
  const incomingKey = normalizeMemoryKeyText(incoming)
  if (existingKey.includes(incomingKey)) {
    return existing
  }
  if (incomingKey.includes(existingKey)) {
    return incoming
  }

  return incoming
}

function mergeMemoryContent(existingContent: string, incomingContent: string): string {
  const existing = existingContent.trim()
  const incoming = incomingContent.trim()
  if (!existing) {
    return incoming
  }
  if (!incoming) {
    return existing
  }

  const existingKey = normalizeMemoryKeyText(existing)
  const incomingKey = normalizeMemoryKeyText(incoming)
  if (existingKey.includes(incomingKey)) {
    return existing
  }
  if (incomingKey.includes(existingKey)) {
    return incoming
  }

  const existingLineKeys = new Set(
    existing
      .split(/\r?\n/)
      .map((line) => normalizeMemoryKeyText(line))
      .filter((line) => !line.isBlank)
  )
  const incomingLines = incoming
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      const key = normalizeMemoryKeyText(line)
      return !key.isBlank && !existingLineKeys.has(key)
    })

  return !incomingLines.isEmpty
    ? [existing, '补充更新', incomingLines.join('\n')].join('\n\n')
    : existing
}

function buildMergedMemoryMetadata(
  existingMetadata: JsonObject,
  incomingMetadata: JsonObject,
  decision: Pick<MemoryMergeDecision, 'reason' | 'confidence'>,
  now: number
): JsonObject {
  const existingSourceSessionId = readString(existingMetadata.sourceSessionId, '')
  const incomingSourceSessionId = readString(incomingMetadata.sourceSessionId, '')
  const latestSessionId = readString(incomingMetadata.sessionId, '') || incomingSourceSessionId

  return {
    ...existingMetadata,
    ...incomingMetadata,
    ...(existingSourceSessionId || incomingSourceSessionId
      ? { sourceSessionId: existingSourceSessionId || incomingSourceSessionId }
      : {}),
    ...(latestSessionId ? { lastMergedSessionId: latestSessionId } : {}),
    lastMergedAt: now,
    lastMergeReason: decision.reason,
    lastMergeConfidence: Number(decision.confidence.toFixed(3)),
  }
}

function buildMergedMemoryInput(
  input: MemoryUpsertInput,
  existing: MemoryRecord,
  decision: Pick<MemoryMergeDecision, 'reason' | 'confidence'>,
  options: MemoryMergeBuildOptions = {}
): MemoryUpsertInput {
  const existingMetadata = normalizeJsonObject(existing.metadata)
  const incomingMetadata = normalizeJsonObject(input.metadata)

  return {
    id: existing.id,
    kind: input.kind,
    title: input.title,
    summary: mergeMemorySummary(existing.summary, input.summary),
    content: compressContent(
      mergeMemoryContent(existing.content, input.content),
      CurationMergedContentMaxChars
    ),
    source: input.source?.trim() || existing.source,
    tags: mergeUniqueStrings([...(existing.tags ?? []), ...(input.tags ?? [])], 24),
    metadata: buildMergedMemoryMetadata(
      existingMetadata,
      incomingMetadata,
      decision,
      options.now?.() ?? Date.now()
    ),
  }
}

export {
  AutoMergeCandidateLimit,
  AutoMergeConfidenceThreshold,
  buildMemorySearchQuery,
  buildMergedMemoryInput,
  calculateOverlapScore,
  calculateTagOverlapScore,
  containsComparableText,
  CurationMergedContentMaxChars,
  extractMemoryScope,
  extractMemoryTokens,
  findAutoMergeCandidate,
  mergeMemoryContent,
  mergeMemorySummary,
  normalizeMemoryKeyText,
  normalizeMemoryMatchText,
  scoreMemoryMergeCandidate,
}
export type { MemoryMergeBuildOptions, MemoryMergeCandidate, MemoryMergeDecision, MemoryScope }
