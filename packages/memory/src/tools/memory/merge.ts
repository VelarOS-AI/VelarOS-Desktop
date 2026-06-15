import type { MemorySearchResult } from '@velaros/core/types'

import type { MemoryMergeDecision, MemoryScope, MemoryToolContext, SaveMemoryInput } from './schema'
import { ensureMemoryScopeCompatible } from './scope'

export type { MemoryMergeDecision as SharedMemoryMergeDecision } from '../../memory/curation'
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
} from '../../memory/curation'

import {
  AutoMergeCandidateLimit,
  buildMemorySearchQuery,
  findAutoMergeCandidate,
} from '../../memory/curation'

async function resolveMemoryMergeDecision(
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
    return {
      decision: {
        ...autoMergeDecision,
        action: 'merged',
      },
      candidates,
      searched: true,
    }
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

export { resolveMemoryMergeDecision }
