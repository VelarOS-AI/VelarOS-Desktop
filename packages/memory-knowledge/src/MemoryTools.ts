import { z } from 'zod'

import { MemoryKinds } from '@velaros/core/constants/storage'
import type {
  MemoryKind,
  MemoryRecord,
  MemorySearchResult,
  SessionLineageContext,
} from '@velaros/core/types'
import { readStringScalar } from '@velaros/core/utils/unknownJsonRecord'

import type { MemoryMergeDecision as SharedMemoryMergeDecision } from './memory/curation'
import {
  AutoMergeCandidateLimit,
  buildMemorySearchQuery,
  findAutoMergeCandidate,
} from './memory/curation'
import type { VelaTool } from './Types'

export type { MemoryMergeDecision as SharedMemoryMergeDecision } from './memory/curation'
export {
  AutoMergeCandidateLimit,
  AutoMergeConfidenceThreshold,
  buildMemorySearchQuery,
  buildMergedMemoryInput,
  calculateOverlapScore,
  calculateTagOverlapScore,
  containsComparableText,
  extractMemoryTokens,
  findAutoMergeCandidate,
  mergeMemoryContent,
  mergeMemorySummary,
  normalizeMemoryKeyText,
  normalizeMemoryMatchText,
  scoreMemoryMergeCandidate,
} from './memory/curation'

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
  sessionId: string,
  lineage?: LooseOptional<SessionLineageContext>
): Record<string, unknown> {
  const normalizedSessionId = sessionId.trim()
  // 没有有效 sessionId 时保留原 metadata，不额外写空字段。
  if (normalizedSessionId.isBlank) return metadata ?? {}
  const normalizedLineage = buildSessionLineageMetadata(lineage, normalizedSessionId)

  return {
    ...metadata,
    // 如果调用方已经传了有效 sessionId，就尊重调用方；否则填当前 session。
    sessionId: readStringScalar(metadata?.sessionId) ?? normalizedSessionId,
    // sourceSessionId 用于保留最初产生这条记忆的会话。
    sourceSessionId: readStringScalar(metadata?.sourceSessionId) ?? normalizedSessionId,
    sessionLineage: metadata?.sessionLineage ?? normalizedLineage,
  }
}

function buildSessionLineageMetadata(
  lineage: LooseOptional<SessionLineageContext>,
  fallbackSessionId: string
): Record<string, unknown> {
  const sessionId = lineage?.sessionId?.trim() || fallbackSessionId
  const branchId = lineage?.activeBranchId?.trim()
  const visibleBranchIds = (lineage?.visibleBranchIds ?? [])
    .map((id) => id.trim())
    .filter((id) => !id.isBlank)
    .unique()
  const activeCheckpointId = lineage?.activeCheckpointId?.trim()
  const cutoffTimestamp = numberOrNull(lineage?.cutoffTimestamp)

  return {
    schemaVersion: 1,
    sessionId,
    branchId: toOptional(branchId),
    visibleBranchIds,
    activeCheckpointId: toOptional(activeCheckpointId),
    cutoffTimestamp: toOptional(cutoffTimestamp),
  }
}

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
  mode?: 'search' | 'browse' | 'entity' | 'profile'
  query?: string
  kind?: MemoryKind
  kinds?: MemoryKind[]
  entityName?: string
  entityType?: string
  limit?: number
  createdAfter?: string
  workspaceRoot?: string
  taskKey?: string
}

export interface ArchiveMemoryInput extends Record<string, unknown> {
  id: string
  reason?: string
}

/** `search_memories` 返回的紧凑记忆结构，供富卡片和模型摘要共同使用。 */
export interface RichMemoryRecord {
  id: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  createdAt: number
  updatedAt: number
  score?: number
  snippet?: string
}

export interface MemoryMergeDecision extends SharedMemoryMergeDecision {
  action: 'merged' | 'updated-by-title'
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
  if (!scope.workspaceRoot) return

  const existingWorkspaceRoot = readStringMetadata(existing.metadata, 'workspaceRoot')
  if (!existingWorkspaceRoot || existingWorkspaceRoot === scope.workspaceRoot) return

  throw new Error('mergeWithMemoryId 指向了其他工作区的记忆，已阻止跨项目合并。')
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

/** 将普通 MemoryRecord 或搜索结果统一压缩成工具输出结构。 */
export function compactMemory(memory: MemoryRecord | MemorySearchResult): RichMemoryRecord {
  const search = memory as MemorySearchResult
  return {
    id: memory.id,
    kind: memory.kind,
    title: memory.title,
    summary: memory.summary,
    content: memory.content,
    source: memory.source,
    tags: memory.tags,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: toOptional(numberOrNull(search.score)),
    snippet: optionalWhen(isString, search.snippet),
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
  if (autoMergeDecision) return {
      decision: {
        ...autoMergeDecision,
        action: 'merged',
      },
      candidates,
      searched: true,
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
    if (match) return {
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

  return { decision: null, candidates, searched: true }
}
