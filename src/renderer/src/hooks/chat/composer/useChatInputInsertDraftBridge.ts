import type { MutableRefObject, RefObject } from 'react'

import type { TimerScope } from '@velaros/core/utils/TimerScope'

import { focusComposerTextareaNextFrame } from '@components/chat/composer/chatInputComposerFocus.utils'
import { useEventListener, useMemoizedFn } from '@hooks/generic'
import {
  appendChatDraftText,
  claimChatDraftInsertion,
  InsertChatDraftEventName,
} from '@utils/chat/chatDraftInsertion.utils'

export function useChatInputInsertDraftBridge(
  textareaRef: RefObject<Nullable<HTMLTextAreaElement>>,
  valueRef: MutableRefObject<string>,
  onValueChangeLatest: MutableRefObject<(value: string) => void>,
  timers: TimerScope
): void {
  const handleInsertChatDraft = useMemoizedFn((event: Event): void => {
    const insertion = claimChatDraftInsertion(event)

    if (!insertion) return

    const nextValue = insertion.replace
      ? insertion.text
      : appendChatDraftText(valueRef.current, insertion.text)
    valueRef.current = nextValue
    onValueChangeLatest.current(nextValue)
    focusComposerTextareaNextFrame(textareaRef, timers)
  })

  useEventListener(InsertChatDraftEventName, handleInsertChatDraft)
}
