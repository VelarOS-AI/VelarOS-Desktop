import { resolveDesktopMemoryScope } from './DesktopMemoryScope'
import {
  type MemoryRecallItem,
  type MemoryRecallOptions,
  SYSTEM_MEMORY_SCOPE,
} from '@velaros-ai/memory'
import type { ChatGenerateSuggestionsRequest } from '@velaros/ipc'
import type { SuggestionMemoryContext } from '../../../main/platform/domain/rules/AssistanceRules'
import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

/** 只读取当前建议所属实体的稳定记忆，由 Memory 模块负责 scope 与 Claim 策略。 */
export function readChatSuggestionMemories(
  source: { recall(query: string, options?: MemoryRecallOptions): MemoryRecallItem[] },
  request: ChatGenerateSuggestionsRequest
): SuggestionMemoryContext {
  const scopeId = resolveChatSuggestionMemoryScope(request)
  if (!scopeId) return { count: 0, content: '' }
  const memories = selectEligibleSuggestionMemories(
    source.recall(
      request.phase === 'next-turn' ? (request.transcript?.trim() ?? '').slice(-2_000) : '',
      {
        limit: request.phase === 'new-session' ? 18 : 8,
        scopeId,
        workspaceRoot: request.workspaceRoot?.trim() || undefined,
        includeGlobal: false,
        excludeSessionId: request.sessionId,
        excludeAgentConversationEchoes: true,
        categories: ['preference', 'goal', 'task', 'project', 'interest', 'procedure', 'fact'],
      }
    ),
    scopeId
  )
  return { count: memories.length, content: formatSuggestionMemoryContext(memories) }
}

/** 建议必须有明确的空间实体，不回落到其他空间的记忆。 */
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
