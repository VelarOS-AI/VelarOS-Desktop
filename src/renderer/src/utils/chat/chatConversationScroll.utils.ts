import type { ChatMessage } from '@velaros/core/types'

import type { ChatMessageRunMarker, ChatTurnContextSnapshot } from '@hooks/chat'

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

interface ConversationRecalledMemoryMapInput {
  messages: readonly ChatMessage[]
  messageRunMarkers: readonly ChatMessageRunMarker[]
  turnContexts: readonly ChatTurnContextSnapshot[]
}

function findLatestRecalledMemoryContextInTurnRange(
  turnContexts: readonly ChatTurnContextSnapshot[],
  minExclusiveTurn: number,
  maxInclusiveTurn: number
): Nullable<ChatTurnContextSnapshot> {
  let latestContext: Nullable<ChatTurnContextSnapshot> = null

  for (const context of turnContexts) {
    if (context.turn <= minExclusiveTurn || context.turn > maxInclusiveTurn) continue
    if ((context.recalledMemories ?? []).isEmpty) continue
    if (
      latestContext &&
      (context.turn < latestContext.turn ||
        (context.turn === latestContext.turn && context.timestamp <= latestContext.timestamp))
    ) continue

    latestContext = context
  }

  return latestContext
}

export function buildConversationRecalledMemoryMap({
  messages,
  messageRunMarkers,
  turnContexts,
}: ConversationRecalledMemoryMapInput): Map<string, ChatTurnContextSnapshot['recalledMemories']> {
  const recalledMemoryMap = new Map<string, ChatTurnContextSnapshot['recalledMemories']>()
  if (messages.isEmpty || messageRunMarkers.isEmpty || turnContexts.isEmpty) return recalledMemoryMap

  const markerByMessageId = new Map<string, ChatMessageRunMarker>()
  for (const marker of messageRunMarkers) {
    markerByMessageId.set(marker.messageId, marker)
  }

  let previousAssistantTurnCount = 0

  for (const message of messages) {
    if (message.role !== 'assistant') continue

    const marker = markerByMessageId.get(message.id)
    const turnCount = marker?.turnCount
    if (!isFiniteNumber(turnCount) || turnCount <= 0) continue

    const latestContext = findLatestRecalledMemoryContextInTurnRange(
      turnContexts,
      previousAssistantTurnCount,
      turnCount
    )
    if (latestContext && !latestContext.recalledMemories.isEmpty) {
      recalledMemoryMap.set(message.id, latestContext.recalledMemories)
    }

    previousAssistantTurnCount = Math.max(previousAssistantTurnCount, turnCount)
  }

  return recalledMemoryMap
}
