import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isString } from '@velaros-ai/core'
import { HTML_PREVIEW_PROMPT_EVENT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'

import {
  useEventListener,
  useLatest,
  useMemoizedFn,
  useMonotonicAsyncRequest,
} from '@hooks/generic'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'

import { type ChatComposerSubmission } from '../runtime/models/chatTypes'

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
  const { completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const clearPreflightNoticeLatest = useLatest(clearPreflightNotice)
  const onFallbackDraftLatest = useLatest(onFallbackDraft)
  const sendMessageLatest = useLatest(sendMessage)
  const validateBeforeSendLatest = useLatest(validateBeforeSend)
  const isAwaitingInteractionLatest = useLatest(isAwaitingInteraction)
  const localeLatest = useLatest(locale)

  const handleWidgetPrompt = useMemoizedFn((event: Event): void => {
    const prompt =
      event instanceof CustomEvent && isString(event.detail?.prompt)
        ? event.detail.prompt.trim()
        : ''

    if (prompt.isBlank) return

    if (isAwaitingInteractionLatest.current) {
      onFallbackDraftLatest.current(prompt)
      return
    }

    void (async () => {
      const generation = start()

      try {
        const submission = await buildComposerMessage(prompt, [], localeLatest.current)

        if (!isActive(generation)) return

        const canProceed = await validateBeforeSendLatest.current()

        if (!isActive(generation)) return

        if (!canProceed) {
          onFallbackDraftLatest.current(prompt)
          return
        }

        clearPreflightNoticeLatest.current()
        await sendMessageLatest.current(submission)
      } finally {
        completeIfActive(generation)
      }
    })()
  })

  useEventListener(HTML_PREVIEW_PROMPT_EVENT, handleWidgetPrompt)
}
