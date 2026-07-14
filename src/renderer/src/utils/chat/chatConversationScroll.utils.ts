import type { ChatMessage } from '@velaros/core/types'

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
