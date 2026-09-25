import type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'
import { useChatExecutionFailureHandler } from './useChatExecutionFailureHandler'
import { useChatExecutionSendMessage } from './useChatExecutionSendMessage'
import { useChatExecutionStop } from './useChatExecutionStop'
import { useChatInteractionAnswer } from './useChatInteractionAnswer'

export type { UseChatExecutionActionsOptions, UseChatExecutionActionsReturn } from './types'

export function useChatExecutionActions({
  locale,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  markSessionStreaming,
  isSessionStreaming,
}: UseChatExecutionActionsOptions): UseChatExecutionActionsReturn {
  const handleExecutionFailureForSession = useChatExecutionFailureHandler({
    locale,
    isSessionStreaming,
    discardSessionStreamState,
  })

  const sendMessage = useChatExecutionSendMessage({
    locale,
    prepareSessionStreamStart,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const answerInteraction = useChatInteractionAnswer({
    prepareSessionStreamStart,
    markSessionStreaming,
    handleExecutionFailureForSession,
  })

  const stopStreaming = useChatExecutionStop({ locale, interruptActiveStream })

  return { sendMessage, answerInteraction, stopStreaming }
}
