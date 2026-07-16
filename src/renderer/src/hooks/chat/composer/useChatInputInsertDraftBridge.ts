import type { MutableRefObject, RefObject } from 'react'

import type { TimerScope } from '@velaros/core/utils/TimerScope'

import { focusComposerTextareaNextFrame } from '@components/chat/composer/chatInputComposerFocus.utils'
import { useEventListener, useMemoizedFn } from '@hooks/generic'
import {
  appendChatDraftText,
  canClaimChatDraftInsertion,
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
    const textarea = textareaRef.current
    // 同一窗口可能同时挂着多个工作区的 ChatInput。隐藏/禁用的输入框
    // 不能抢先 claim，否则引导会认为草稿已写入，实际可见输入框仍为空。
    if (!canClaimChatDraftInsertion(textarea)) return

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
