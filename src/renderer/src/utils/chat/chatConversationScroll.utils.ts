import type { ChatMessage } from '@velaros/core/types'

import type { ChatTurnContextSnapshot } from '@hooks/chat'

export interface OlderMessageSentinelState {
  hasOlderMessages: boolean
  hasLoadHandler: boolean
  initialBottomScrollSettled: boolean
}

export function shouldObserveOlderMessageSentinel({
  hasOlderMessages,
  hasLoadHandler,
  initialBottomScrollSettled,
}: OlderMessageSentinelState): boolean {
  return hasOlderMessages && hasLoadHandler && initialBottomScrollSettled
}

export function findLatestAssistantConversationMessage(
  messages: readonly ChatMessage[]
): Nullable<ChatMessage> {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'assistant') return message
  }

  return null
}

export function findLatestConversationRecalledMemories(
  turnContexts: readonly ChatTurnContextSnapshot[]
): ChatTurnContextSnapshot['recalledMemories'] {
  let latestContext: Nullable<ChatTurnContextSnapshot> = null

  for (const context of turnContexts) {
    if ((context.recalledMemories ?? []).isEmpty) continue
    if (
      latestContext &&
      (context.turn < latestContext.turn ||
        (context.turn === latestContext.turn && context.timestamp <= latestContext.timestamp))
    ) continue

    latestContext = context
  }

  return latestContext ? latestContext.recalledMemories : []
}
