import type { MutableRefObject, RefObject } from 'react'

import { useEventListener, useMemoizedFn } from '@hooks/generic'
import {
  appendChatDraftText,
  claimInsertChatDraftText,
  InsertChatDraftEventName,
} from '@utils/chat/chatDraftInsertion.utils'

import { focusComposerTextareaNextFrame } from './chatInputComposerFocus.utils'

export function useChatInputInsertDraftBridge(
  textareaRef: RefObject<HTMLTextAreaElement | null>,
  valueRef: MutableRefObject<string>,
  onValueChangeLatest: MutableRefObject<(value: string) => void>,
): void {
  const handleInsertChatDraft = useMemoizedFn((event: Event): void => {
    const text = claimInsertChatDraftText(event)

    if (!text) {
      return
    }

    const nextValue = appendChatDraftText(valueRef.current, text)
    valueRef.current = nextValue
    onValueChangeLatest.current(nextValue)
    focusComposerTextareaNextFrame(textareaRef)
  })

  useEventListener(InsertChatDraftEventName, handleInsertChatDraft)
}
