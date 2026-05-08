import { useEffect } from 'react'
import type { AppLocale } from '@shared/types'
import type { ChatComposerSubmission } from '../runtime/models/chatTypes'
import { buildComposerMessage } from '@/utils/chat/chatComposer.utils'

const WidgetPromptEventName = 'velaros:widget-prompt'

interface UseWidgetPromptBridgeOptions {
  clearPreflightNotice: () => void
  isAwaitingInteraction: boolean
  locale: AppLocale
  onFallbackDraft: (prompt: string) => void
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  validateBeforeSend: () => Promise<boolean>
}

export function useWidgetPromptBridge({
  clearPreflightNotice,
  isAwaitingInteraction,
  locale,
  onFallbackDraft,
  sendMessage,
  validateBeforeSend,
}: UseWidgetPromptBridgeOptions): void {
  useEffect(() => {
    const handleWidgetPrompt = (event: Event): void => {
      const prompt =
        event instanceof CustomEvent && typeof event.detail?.prompt === 'string'
          ? event.detail.prompt.trim()
          : ''

      if (prompt.isBlank) {
        return
      }

      if (isAwaitingInteraction) {
        onFallbackDraft(prompt)
        return
      }

      void (async () => {
        const submission = await buildComposerMessage(prompt, [], locale)
        const canProceed = await validateBeforeSend()
        if (!canProceed) {
          onFallbackDraft(prompt)
          return
        }

        clearPreflightNotice()
        await sendMessage(submission)
      })()
    }

    window.addEventListener(WidgetPromptEventName, handleWidgetPrompt)
    return () => window.removeEventListener(WidgetPromptEventName, handleWidgetPrompt)
  }, [
    clearPreflightNotice,
    isAwaitingInteraction,
    locale,
    onFallbackDraft,
    sendMessage,
    validateBeforeSend,
  ])
}
