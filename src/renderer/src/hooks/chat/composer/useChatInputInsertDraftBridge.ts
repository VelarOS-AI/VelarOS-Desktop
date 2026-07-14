import type { MutableRefObject, RefObject } from 'react'

import type { TimerScope } from '@velaros/core/utils/TimerScope'

import { focusComposerTextareaNextFrame } from '@components/chat/composer/chatInputComposerFocus.utils'
import { useEventListener, useMemoizedFn } from '@hooks/generic'
import {
  appendChatDraftText,
  claimInsertChatDraftText,
  InsertChatDraftEventName,
} from '@utils/chat/chatDraftInsertion.utils'

export function useChatInputInsertDraftBridge(
  textareaRef: RefObject<Nullable<HTMLTextAreaElement>>,
  valueRef: MutableRefObject<string>,
  onValueChangeLatest: MutableRefObject<(value: string) => void>,
  timers: TimerScope
): void {
  const handleInsertChatDraft = useMemoizedFn((event: Event): void => {
    const text = claimInsertChatDraftText(event)

    if (!text) return

    const nextValue = appendChatDraftText(valueRef.current, text)
    valueRef.current = nextValue
    onValueChangeLatest.current(nextValue)
    focusComposerTextareaNextFrame(textareaRef, timers)
  })

  useEventListener(InsertChatDraftEventName, handleInsertChatDraft)
}
