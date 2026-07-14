import { z } from 'zod'

import type { ChatSuggestionItem, ChatSuggestionPhase } from '@velaros/core/types'
import type { MemoryRecallItem } from '@velaros/memory'

export const MinimumNewSessionSuggestionMemoryCount = 5

export const ChatSuggestionDraftSetSchema = z.object({
  suggestions: z
    .array(
      z.object({
        title: z.string().min(1).max(80),
        prompt: z.string().min(1).max(1_200),
        reason: z.string().min(1).max(240),
        confidence: z.number().min(0).max(1),
      })
    )
    .max(8),
})

export type ChatSuggestionDraftSet = z.infer<typeof ChatSuggestionDraftSetSchema>

/**
 * 新会话推荐只建立在已经成为稳定 Claim 的记忆上。低置信度、空摘要和重复 Claim
 * 不参与“记忆量够不够”的门槛，避免用原始聊天数量伪装成真实了解。
 */
export function selectEligibleSuggestionMemories(
  memories: readonly MemoryRecallItem[]
): MemoryRecallItem[] {
  const seenClaimIds = new Set<string>()
  const eligible: MemoryRecallItem[] = []

  for (const memory of memories) {
    if (memory.confidence < 0.45) continue
    if (!memory.title.trim() && !memory.summary.trim()) continue
    if (seenClaimIds.has(memory.claimId)) continue

    seenClaimIds.add(memory.claimId)
    eligible.push(memory)
  }

  return eligible
}

export function formatSuggestionMemoryContext(memories: readonly MemoryRecallItem[]): string {
  return memories
    .map((memory, index) => {
      const body = memory.summary.trim() || String(memory.value ?? '').trim()
      return [
        `${index + 1}. ${memory.title.trim() || memory.predicate}`,
        body,
        `scope=${memory.scopeType}; confidence=${memory.confidence.toFixed(2)}`,
      ]
        .filter((line) => !!line.trim())
        .join('\n')
    })
    .join('\n\n')
}

export function normalizeChatSuggestionDrafts(
  phase: ChatSuggestionPhase,
  draftSet: ChatSuggestionDraftSet
): ChatSuggestionItem[] {
  const limit = phase === 'new-session' ? 4 : 3
  const seenPrompts = new Set<string>()

  return [...draftSet.suggestions]
    .sort((left, right) => right.confidence - left.confidence)
    .flatMap((draft) => {
      const title = draft.title.trim().slice(0, 80)
      const prompt = draft.prompt.trim().slice(0, 1_200)
      const reason = draft.reason.trim().slice(0, 240)
      const promptKey = prompt.toLocaleLowerCase()
      if (!title || !prompt || !reason || seenPrompts.has(promptKey)) return []

      seenPrompts.add(promptKey)
      return [
        {
          id: `${phase}:${seenPrompts.size}`,
          title,
          prompt,
          reason,
          confidence: Math.min(1, Math.max(0, draft.confidence)),
        },
      ]
    })
    .slice(0, limit)
}
