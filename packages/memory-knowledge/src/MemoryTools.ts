import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type {
  MemoryKind,
  MemoryRecord,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { MemoryReadCapability, MemoryWriteCapability } from './Capabilities'
import type { VelaTool } from './Types'

/** 对模型开放的记忆类型 schema。 */
export const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

/** 给记忆元数据补充当前 session 标识，便于后续按会话追溯来源。 */
export function buildSessionMemoryMetadata(
  metadata: Record<string, unknown> | undefined,
  sessionId: string
): Record<string, unknown> {
  const normalizedSessionId = sessionId.trim()
  // 没有有效 sessionId 时保留原 metadata，不额外写空字段。
  if (normalizedSessionId.isBlank) {
    return metadata ?? {}
  }

  return {
    ...metadata,
    // 如果调用方已经传了有效 sessionId，就尊重调用方；否则填当前 session。
    sessionId: isNonBlankString(metadata?.sessionId) ? metadata.sessionId : normalizedSessionId,
    // sourceSessionId 用于保留最初产生这条记忆的会话。
    sourceSessionId: isNonBlankString(metadata?.sourceSessionId)
      ? metadata.sourceSessionId
      : normalizedSessionId,
  }
}

export const AutoMergeCandidateLimit = 6
export const AutoMergeConfidenceThreshold = 0.82

export interface SaveMemoryInput extends Record<string, unknown> {
  kind: MemoryKind
  title: string
  summary?: string
  content: string
  source?: string
  tags?: string[]
  metadata?: Record<string, unknown>
  workspaceRoot?: string
  taskKey?: string
  mergeWithMemoryId?: string
  upsertByTitle?: boolean
}

export interface SearchMemoriesInput extends Record<string, unknown> {
  query: string
  kinds?: MemoryKind[]
  limit?: number
  createdAfter?: string
  workspaceRoot?: string
  taskKey?: string
}

export interface ArchiveMemoryInput extends Record<string, unknown> {
  id: string
  reason?: string
}

export interface MemoryMergeDecision {
  existing: MemoryRecord
  action: 'merged' | 'updated-by-title'
  reason: string
  confidence: number
}

export interface MemoryScope {
  workspaceRoot?: string
  taskKey?: string
}

export type MemoryToolContext = Parameters<VelaTool<SaveMemoryInput>['execute']>[1]

export function readStringMetadata(metadata: Record<string, unknown> | undefined, key: string): string {
  const value = metadata?.[key]
  return trimmedStringOrEmpty(value)
}

export function getActiveWorkspaceRoot(ctx: MemoryToolContext): string {
  return ctx.system.getOverview().activeWorkspaceRoot?.trim() ?? ''
}

export function shouldDefaultWorkspaceScopeForKind(kind: MemoryKind): boolean {
  return kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
}

export function resolveSaveMemoryScope(input: SaveMemoryInput, ctx: MemoryToolContext): MemoryScope {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const metadataWorkspaceRoot = readStringMetadata(input.metadata, 'workspaceRoot')
  const defaultWorkspaceRoot = shouldDefaultWorkspaceScopeForKind(input.kind)
    ? getActiveWorkspaceRoot(ctx)
    : ''
  const workspaceRoot = explicitWorkspaceRoot || metadataWorkspaceRoot || defaultWorkspaceRoot
  const taskKey = input.taskKey?.trim() || readStringMetadata(input.metadata, 'taskKey')

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

export function shouldDefaultWorkspaceScopeForSearch(kinds: MemoryKind[] | undefined): boolean {
  return (
    !!kinds?.length &&
    kinds.every(
      (kind) =>
        kind === MemoryKinds.PROJECT || kind === MemoryKinds.TASK || kind === MemoryKinds.SESSION
    )
  )
}

export function resolveSearchMemoryScope(
  input: Pick<SearchMemoriesInput, 'kinds' | 'workspaceRoot' | 'taskKey'>,
  ctx: MemoryToolContext
): MemoryScope {
  const explicitWorkspaceRoot = input.workspaceRoot?.trim()
  const defaultWorkspaceRoot = shouldDefaultWorkspaceScopeForSearch(input.kinds)
    ? getActiveWorkspaceRoot(ctx)
    : ''
  const workspaceRoot = explicitWorkspaceRoot || defaultWorkspaceRoot
  const taskKey = input.taskKey?.trim()

  return {
    workspaceRoot: workspaceRoot || undefined,
    taskKey: taskKey || undefined,
  }
}

export function applyMemoryScopeMetadata(
  metadata: Record<string, unknown>,
  scope: MemoryScope
): Record<string, unknown> {
  return {
    ...metadata,
    workspaceRoot: toOptional(scope.workspaceRoot),
    taskKey: toOptional(scope.taskKey),
  }
}

export function ensureMemoryScopeCompatible(existing: MemoryRecord, scope: MemoryScope): void {
  if (!scope.workspaceRoot) {
    return
  }

  const existingWorkspaceRoot = readStringMetadata(existing.metadata, 'workspaceRoot')
  if (!existingWorkspaceRoot || existingWorkspaceRoot === scope.workspaceRoot) {
    return
  }

  throw new Error('mergeWithMemoryId 指向了其他工作区的记忆，已阻止跨项目合并。')
}

export function buildMemorySearchQuery(input: SaveMemoryInput): string {
  return [input.title, input.summary, input.tags?.join(' '), input.content.slice(0, 900)]
    .filter((part): part is string => !!part && !part.isBlank)
    .join('\n')
    .slice(0, 1_200)
}

export function normalizeMemoryMatchText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeMemoryKeyText(value: string): string {
  return normalizeMemoryMatchText(value).replace(/\s+/g, '')
}

export function extractMemoryTokens(value: string): Set<string> {
  const tokens = new Set<string>()
  const words = normalizeMemoryMatchText(value).match(/[\p{L}\p{N}]+/gu) ?? []

  for (const word of words) {
    const hanChars = word.match(/\p{Script=Han}/gu) ?? []
    if (hanChars.length === 1) {
      tokens.add(hanChars[0])
    }
    for (let index = 0; index < hanChars.length - 1; index++) {
      tokens.add(`${hanChars[index]}${hanChars[index + 1]}`)
    }

    const nonHan = word.replace(/\p{Script=Han}/gu, '')
    if (nonHan.length >= 2) {
      tokens.add(nonHan)
    } else if (!hanChars.length && word.length >= 2) {
      tokens.add(word)
    }
  }

  return tokens
}

export function calculateOverlapScore(left: string, right: string): number {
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

export function calculateTagOverlapScore(leftTags: string[] = [], rightTags: string[] = []): number {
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

export function containsComparableText(left: string, right: string): boolean {
  const normalizedLeft = normalizeMemoryKeyText(left)
  const normalizedRight = normalizeMemoryKeyText(right)
  if (normalizedLeft.length < 16 || normalizedRight.length < 16) {
    return false
  }

  return normalizedLeft.includes(normalizedRight) || normalizedRight.includes(normalizedLeft)
}

export function scoreMemoryMergeCandidate(
  input: SaveMemoryInput,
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
  const confidence = candidate.score * 0.58 + lexicalOverlap * 0.32 + tagOverlap * 0.1

  return {
    confidence,
    reason:
      tagOverlap > 0 && lexicalOverlap >= 0.45
        ? 'search-and-tag-overlap'
        : 'search-and-text-overlap',
  }
}

export function findAutoMergeCandidate(
  input: SaveMemoryInput,
  candidates: MemorySearchResult[]
): Nullable<MemoryMergeDecision> {
  const scored = candidates
    .filter((candidate) => candidate.kind === input.kind)
    .map((candidate) => ({
      candidate,
      ...scoreMemoryMergeCandidate(input, candidate),
    }))
    .sort((left, right) => right.confidence - left.confidence)

  const best = scored.first
  if (!best || best.confidence < AutoMergeConfidenceThreshold) {
    return null
  }

  return {
    existing: best.candidate,
    action: 'merged',
    reason: best.reason,
    confidence: best.confidence,
  }
}

export function mergeUniqueStrings(values: Array<string | undefined>, limit: number): string[] {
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

export function mergeMemorySummary(existingSummary: string, incomingSummary = ''): string {
  const existing = existingSummary.trim()
  const incoming = incomingSummary.trim()
  if (!existing) return incoming
  if (!incoming) return existing

  const existingKey = normalizeMemoryKeyText(existing)
  const incomingKey = normalizeMemoryKeyText(incoming)
  if (existingKey.includes(incomingKey)) return existing
  if (incomingKey.includes(existingKey)) return incoming

  return incoming
}

export function mergeMemoryContent(existingContent: string, incomingContent: string): string {
  const existing = existingContent.trim()
  const incoming = incomingContent.trim()
  if (!existing) return incoming
  if (!incoming) return existing

  const existingKey = normalizeMemoryKeyText(existing)
  const incomingKey = normalizeMemoryKeyText(incoming)
  if (existingKey.includes(incomingKey)) return existing
  if (incomingKey.includes(existingKey)) return incoming

  const existingLineKeys = new Set(
    existing
      .split(/\r?\n/)
      .map((line) => normalizeMemoryKeyText(line))
      .filter((line) => line.length > 0)
  )
  const incomingLines = incoming
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => {
      const key = normalizeMemoryKeyText(line)
      return !key.isEmpty && !existingLineKeys.has(key)
    })

  if (incomingLines.isEmpty) {
    return existing
  }

  return [existing, '补充更新', incomingLines.join('\n')].join('\n\n')
}

export function mergeMemoryMetadata(
  existingMetadata: Record<string, unknown>,
  incomingMetadata: Record<string, unknown>,
  sessionId: string
): Record<string, unknown> {
  const existingSourceSessionId = existingMetadata.sourceSessionId
  const incomingSourceSessionId = incomingMetadata.sourceSessionId

  return {
    ...existingMetadata,
    ...incomingMetadata,
    sourceSessionId: isNonBlankString(existingSourceSessionId)
      ? existingSourceSessionId
      : incomingSourceSessionId,
    lastMergedSessionId: sessionId,
    lastMergedAt: Date.now(),
  }
}

export function buildMergedMemoryInput(
  input: SaveMemoryInput,
  existing: MemoryRecord,
  metadata: Record<string, unknown>,
  sessionId: string
): MemoryUpsertInput {
  return {
    id: existing.id,
    kind: input.kind,
    title: input.title,
    summary: mergeMemorySummary(existing.summary, input.summary),
    content: mergeMemoryContent(existing.content, input.content),
    source: input.source?.trim() || existing.source,
    tags: mergeUniqueStrings([...(existing.tags ?? []), ...(input.tags ?? [])], 24),
    metadata: mergeMemoryMetadata(existing.metadata, metadata, sessionId),
  }
}

export function compactRelatedMemory(candidate: MemorySearchResult) {
  return {
    id: candidate.id,
    kind: candidate.kind,
    title: candidate.title,
    summary: candidate.summary,
    score: candidate.score,
    matchType: candidate.matchType,
  }
}

export async function resolveMemoryMergeDecision(
  input: SaveMemoryInput,
  ctx: MemoryToolContext,
  scope: MemoryScope
): Promise<{
  decision: Nullable<MemoryMergeDecision>
  candidates: MemorySearchResult[]
  searched: boolean
}> {
  const query = buildMemorySearchQuery(input)
  const candidates = query.isBlank
    ? []
    : await ctx.memory.searchMemories(query, {
        kinds: [input.kind],
        limit: AutoMergeCandidateLimit,
        workspaceRoot: scope.workspaceRoot,
        taskKey: scope.taskKey,
      })

  if (input.mergeWithMemoryId && !input.mergeWithMemoryId.isBlank) {
    const existing = await ctx.memory.getMemory(input.mergeWithMemoryId)
    if (existing.kind !== input.kind) {
      throw new Error('mergeWithMemoryId 指向的记忆类型与本次保存类型不一致。')
    }
    ensureMemoryScopeCompatible(existing, scope)

    return {
      decision: {
        existing,
        action: 'merged',
        reason: 'explicit-merge-id',
        confidence: 1,
      },
      candidates,
      searched: true,
    }
  }

  const autoMergeDecision = findAutoMergeCandidate(input, candidates)
  if (autoMergeDecision) {
    return { decision: autoMergeDecision, candidates, searched: true }
  }

  if (input.upsertByTitle) {
    const existing = await ctx.memory.listMemories({
      kinds: [input.kind],
      workspaceRoot: scope.workspaceRoot,
      taskKey: scope.taskKey,
    })
    const match = existing.find(
      (memory) => memory.title.trim().toLowerCase() === input.title.trim().toLowerCase()
    )
    if (match) {
      return {
        decision: {
          existing: match,
          action: 'updated-by-title',
          reason: 'title-exact-list-fallback',
          confidence: 1,
        },
        candidates,
        searched: true,
      }
    }
  }

  return { decision: null, candidates, searched: true }
}
