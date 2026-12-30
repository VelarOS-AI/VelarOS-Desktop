import type { ChatSuggestionItem } from '@velaros/ipc/protocol'

import { isEmpty } from '@velaros-ai/velaros/core'

/**
 * 清空建议时保留已经为空的引用。
 *
 * 流式会话会高频刷新 session/runtime；若每次 effect 都写入新的 `[]`，React 会把本来没有变化的
 * 空态也当成新状态，继而再次触发外部 store 同步与 effect。这里把“清空”做成真正的幂等操作。
 */
export function clearChatSuggestionItems(current: ChatSuggestionItem[]): ChatSuggestionItem[] {
  return isEmpty(current) ? current : []
}

/** 草稿清空、切换会话、同一回合重新挂载时也不再取已作废的建议。 */
export class FollowUpOwnership {
  private readonly discarded = new Map<string, string>()
  public accepts(sessionId: string, inputId: string) {
    return this.discarded.get(sessionId) !== inputId
  }
  public discard(sessionId: string, inputId: string) {
    this.discarded.set(sessionId, inputId)
  }
}
