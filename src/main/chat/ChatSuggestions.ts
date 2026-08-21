import { resolveDesktopMemoryScope } from '@mods/memory/main/DesktopMemoryScope'
import type { ChatSuggestionItem, ChatSuggestionPhase } from '@velaros-ai/agent/protocol'
import { type MemoryRecallItem, SYSTEM_MEMORY_SCOPE } from '@velaros-ai/memory'
import { z } from 'zod'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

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

export function resolveChatSuggestionMemoryScope(input: {
  space?: WorkspaceSpaceKind
  workspaceRoot?: string
  browserSiteUrl?: string
}): Nullable<string> {
  const space =
    input.space ??
    (input.browserSiteUrl?.trim()
      ? WorkspaceSpaceKind.Browser
      : input.workspaceRoot?.trim()
        ? WorkspaceSpaceKind.Project
        : WorkspaceSpaceKind.System)
  const scopeId = resolveDesktopMemoryScope({
    scope: space,
    browserModeActive: !!input.browserSiteUrl?.trim(),
    browserSiteUrl: input.browserSiteUrl,
    activeProjectRoot: input.workspaceRoot,
  })

  // 浏览器起始页和无根项目尚无可验证的实体归属。此时宁可没有建议，也不能把它们
  // 降级到 system 共享池，从其他工作区捞内容来填满卡片。绑定实体的空间（memoryScope 非
  // system）一旦 scope 退化回共享 system 池（无 origin/无根），即视为实体未定，不出建议——
  // 读空间 descriptor 的 memoryScope 派生，逐字节等价于按 space 判前缀。
  if (getSpaceDescriptor(space).memoryScope !== 'system' && scopeId === SYSTEM_MEMORY_SCOPE)
    return null
  return scopeId
}

/**
 * 新会话推荐只建立在已经成为稳定 Claim 的记忆上。低置信度、空摘要和重复 Claim
 * 不参与“记忆量够不够”的门槛，避免用原始聊天数量伪装成真实了解。
 */
export function selectEligibleSuggestionMemories(
  memories: readonly MemoryRecallItem[],
  expectedScopeId?: string
): MemoryRecallItem[] {
  const seenClaimIds = new Set<string>()
  const eligible: MemoryRecallItem[] = []

  for (const memory of memories) {
    if (expectedScopeId && memory.scopeId !== expectedScopeId) continue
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
