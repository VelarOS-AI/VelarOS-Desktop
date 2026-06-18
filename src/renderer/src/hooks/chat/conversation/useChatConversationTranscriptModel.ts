import { useMemo } from 'react'

import type { ChatMessage, ChatProviderId } from '@velaros/core/types'

import type { GoalCompletionActivitySummary } from '@components/chat/conversation/models/messageBubbleRenderModel'
import type { ChatMessageRunMarker, ChatRuntimeState, ChatTurnContextSnapshot } from '@hooks/chat'
import {
  buildConversationRecalledMemoryMap,
  findLatestAssistantConversationMessage,
} from '@utils/chat/chatConversationScroll.utils'
import { estimateSessionCost } from '@utils/chat/messageCostEstimate.utils'

type RuntimeUsageTelemetryEntry = ChatRuntimeState['usageTelemetry'][number]

function isRuntimeTimestamp(value: LooseOptional<number>): value is number {
  return isFiniteNumber(value) && value >= 0
}

function filterUsageTelemetryByRunWindow(
  entries: ChatRuntimeState['usageTelemetry'],
  startedAt: Nullable<number>,
  finishedAt: Nullable<number>
): ChatRuntimeState['usageTelemetry'] {
  if (!isRuntimeTimestamp(startedAt)) return entries

  return entries.filter((entry) => {
    if (!isRuntimeTimestamp(entry.timestamp)) return true
    if (entry.timestamp < startedAt) return false
    if (isRuntimeTimestamp(finishedAt) && entry.timestamp > finishedAt) return false

    return true
  })
}

function readUsageEntryTotalTokens(entry: RuntimeUsageTelemetryEntry): Nullable<number> {
  if (isFiniteNumber(entry.totalTokens)) return Math.max(0, entry.totalTokens)

  const inputTokens = isFiniteNumber(entry.inputTokens) ? entry.inputTokens : null
  const outputTokens = isFiniteNumber(entry.outputTokens) ? entry.outputTokens : null
  if (!isPresent(inputTokens) && !isPresent(outputTokens)) return null

  return Math.max(0, inputTokens ?? 0) + Math.max(0, outputTokens ?? 0)
}

function sumUsageTelemetryTotalTokens(
  entries: ChatRuntimeState['usageTelemetry']
): Nullable<number> {
  let total = 0
  let hasTokenUsage = false

  entries.forEach((entry) => {
    const entryTokens = readUsageEntryTotalTokens(entry)
    if (!isPresent(entryTokens)) return

    total += entryTokens
    hasTokenUsage = true
  })

  return hasTokenUsage ? total : null
}

function sumUsageTelemetryReportedCostUsd(
  entries: ChatRuntimeState['usageTelemetry']
): Nullable<number> {
  let total = 0
  let hasReportedCost = false

  entries.forEach((entry) => {
    if (!isFiniteNumber(entry.costUsd)) return

    total += Math.max(0, entry.costUsd)
    hasReportedCost = true
  })

  return hasReportedCost ? total : null
}

function getRuntimeCostContextsForTurn(
  turnContexts: ChatTurnContextSnapshot[],
  maxTurn: Nullable<number>
): ChatTurnContextSnapshot[] {
  if (!isPresent(maxTurn)) return turnContexts

  for (let index = 0; index < turnContexts.length; index += 1) {
    const context = turnContexts[index]
    if (context && context.turn > maxTurn)
      return turnContexts.filter((item) => item.turn <= maxTurn)
  }

  return turnContexts
}

interface UseChatConversationTranscriptModelOptions {
  messages: ChatMessage[]
  queuedMessages: ChatMessage[]
  messageRunMarkers: ChatMessageRunMarker[]
  turnContexts: ChatTurnContextSnapshot[]
  runtime: ChatRuntimeState
  billingModel: LooseOptional<{
    provider: ChatProviderId
    model: string
  }>
  shouldRenderAwaitingInputCard: boolean
}

export interface UseChatConversationTranscriptModelReturn {
  messageRunMarkerMap: Map<string, ChatMessageRunMarker>
  latestCompletedAssistantMessageId: Nullable<string>
  runtimeCostContextMap: Map<string, ChatTurnContextSnapshot[]>
  recalledMemoryMap: Map<string, ChatTurnContextSnapshot['recalledMemories']>
  planUpdateIndexByToolCallId: Map<string, number>
  latestPlanUpdateToolCallId: Nullable<string>
  assistantQuestionMap: Map<string, ChatMessage>
  goalCompletionSummaryByMessageId: Map<string, GoalCompletionActivitySummary>
  guidedInputMessageIds: Set<string>
  activeAwaitingInputMessageId: Nullable<string>
  visibleMessages: ChatMessage[]
}

/** 对话 transcript 渲染所需的派生索引与可见消息列表。 */
export function useChatConversationTranscriptModel({
  messages,
  queuedMessages,
  messageRunMarkers,
  turnContexts,
  runtime,
  billingModel,
  shouldRenderAwaitingInputCard,
}: UseChatConversationTranscriptModelOptions): UseChatConversationTranscriptModelReturn {
  const messageRunMarkerMap = useMemo(() => {
    const nextMessageRunMarkerMap = new Map<string, ChatMessageRunMarker>()

    for (const marker of messageRunMarkers) {
      nextMessageRunMarkerMap.set(marker.messageId, marker)
    }

    return nextMessageRunMarkerMap
  }, [messageRunMarkers])
  const latestCompletedAssistantMessageId = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'assistant') {
        continue
      }
      if (messageRunMarkerMap.get(message.id)?.status === 'completed') return message.id
    }
    return null
  }, [messageRunMarkerMap, messages])
  const runtimeCostContextMap = useMemo(() => {
    const nextMap = new Map<string, ChatTurnContextSnapshot[]>()
    const latestAssistantMessage = findLatestAssistantConversationMessage(messages)

    if (!latestAssistantMessage || turnContexts.isEmpty) return nextMap

    const marker = messageRunMarkerMap.get(latestAssistantMessage.id)
    const maxTurn =
      isNumber(marker?.turnCount) && Number.isFinite(marker.turnCount)
        ? marker.turnCount
        : isPositiveNumber(runtime.completedTurns)
          ? runtime.completedTurns
          : isPositiveNumber(runtime.activeTurn)
            ? runtime.activeTurn
            : null
    const latestRunContexts = getRuntimeCostContextsForTurn(turnContexts, maxTurn)

    if (!latestRunContexts.isEmpty) {
      nextMap.set(latestAssistantMessage.id, latestRunContexts)
    }

    return nextMap
  }, [messageRunMarkerMap, messages, runtime.activeTurn, runtime.completedTurns, turnContexts])
  const recalledMemoryMap = useMemo(
    () =>
      buildConversationRecalledMemoryMap({
        messages,
        messageRunMarkers,
        turnContexts,
      }),
    [messageRunMarkers, messages, turnContexts]
  )
  const { planUpdateIndexByToolCallId, latestPlanUpdateToolCallId } = useMemo(() => {
    const nextMap = new Map<string, number>()
    let planUpdateIndex = 0
    let latestToolCallId: Nullable<string> = null

    messages.forEach((message) => {
      message.blocks.forEach((block) => {
        if (block.type !== 'tool-call' || block.toolName !== 'update_plan') return

        nextMap.set(block.toolCallId, planUpdateIndex)
        latestToolCallId = block.toolCallId
        planUpdateIndex += 1
      })
    })

    return {
      planUpdateIndexByToolCallId: nextMap,
      latestPlanUpdateToolCallId: latestToolCallId,
    }
  }, [messages])
  const assistantQuestionMap = useMemo(() => {
    const nextMap = new Map<string, ChatMessage>()
    let latestUserMessage: Nullable<ChatMessage> = null

    messages.forEach((message) => {
      if (message.role === 'user') {
        latestUserMessage = message
        return
      }

      if (message.role === 'assistant' && latestUserMessage) {
        nextMap.set(message.id, latestUserMessage)
      }
    })

    return nextMap
  }, [messages])
  const goalCompletionSummaryByMessageId = useMemo(() => {
    const nextMap = new Map<string, GoalCompletionActivitySummary>()
    if (!latestCompletedAssistantMessageId) return nextMap

    const runMarker = messageRunMarkerMap.get(latestCompletedAssistantMessageId)
    if (runMarker?.status !== 'completed' || !isTrue(runMarker.goalMode)) return nextMap

    const finishedAt = runtime.lastRunFinishedAt ?? runMarker.timestamp
    const durationMs =
      isRuntimeTimestamp(runtime.lastRunStartedAt) && isRuntimeTimestamp(finishedAt)
        ? Math.max(0, finishedAt - runtime.lastRunStartedAt)
        : null
    const runUsageTelemetry = filterUsageTelemetryByRunWindow(
      runtime.usageTelemetry,
      runtime.lastRunStartedAt,
      finishedAt
    )
    const assistantMessage = messages.find(
      (message) => message.id === latestCompletedAssistantMessageId
    )
    const questionMessage = assistantQuestionMap.get(latestCompletedAssistantMessageId)
    const costEstimate = billingModel
      ? estimateSessionCost({
          provider: billingModel.provider,
          model: billingModel.model,
          messages: [questionMessage, assistantMessage].filter(isPresent),
          turnContexts: runtimeCostContextMap.get(latestCompletedAssistantMessageId) ?? [],
          usageTelemetry: runUsageTelemetry,
        })
      : null
    const totalTokens =
      sumUsageTelemetryTotalTokens(runUsageTelemetry) ??
      (costEstimate ? costEstimate.inputTokens + costEstimate.outputTokens : null)
    const costUsd = costEstimate?.usd ?? sumUsageTelemetryReportedCostUsd(runUsageTelemetry)

    if (!isPresent(durationMs) && !isPresent(totalTokens) && !isPresent(costUsd)) return nextMap

    nextMap.set(latestCompletedAssistantMessageId, {
      durationMs,
      totalTokens,
      costUsd,
    })
    return nextMap
  }, [
    assistantQuestionMap,
    billingModel,
    latestCompletedAssistantMessageId,
    messageRunMarkerMap,
    messages,
    runtime.lastRunFinishedAt,
    runtime.lastRunStartedAt,
    runtime.usageTelemetry,
    runtimeCostContextMap,
  ])
  const guidedInputMessageIds = useMemo(() => {
    const nextIds = new Set<string>()
    let previousMessage: Nullable<ChatMessage> = null

    messages.forEach((message) => {
      if (message.role === 'user' && previousMessage?.role === 'assistant') {
        const previousMarker = messageRunMarkerMap.get(previousMessage.id)

        if (previousMarker?.status === 'awaiting-input') {
          nextIds.add(message.id)
        }
      }

      previousMessage = message
    })

    return nextIds
  }, [messageRunMarkerMap, messages])
  const activeAwaitingInputMessageId = useMemo(() => {
    if (!shouldRenderAwaitingInputCard) return null

    const expectedQuestion = toNullable(runtime.awaitingInputQuestion?.trim())

    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]

      if (message.role !== 'assistant') {
        continue
      }

      const marker = messageRunMarkerMap.get(message.id)

      if (marker?.status !== 'awaiting-input') {
        continue
      }

      if (!expectedQuestion || marker.detail?.trim() === expectedQuestion) return message.id
    }

    return null
  }, [messageRunMarkerMap, messages, runtime.awaitingInputQuestion, shouldRenderAwaitingInputCard])
  const visibleMessages = useMemo(() => {
    const baseMessages = activeAwaitingInputMessageId
      ? messages.filter((message) => message.id !== activeAwaitingInputMessageId)
      : messages

    return queuedMessages.length ? [...baseMessages, ...queuedMessages] : baseMessages
  }, [activeAwaitingInputMessageId, messages, queuedMessages])

  return {
    messageRunMarkerMap,
    latestCompletedAssistantMessageId,
    runtimeCostContextMap,
    recalledMemoryMap,
    planUpdateIndexByToolCallId,
    latestPlanUpdateToolCallId,
    assistantQuestionMap,
    goalCompletionSummaryByMessageId,
    guidedInputMessageIds,
    activeAwaitingInputMessageId,
    visibleMessages,
  }
}
