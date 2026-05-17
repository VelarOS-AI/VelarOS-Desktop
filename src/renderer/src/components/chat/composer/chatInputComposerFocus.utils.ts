import type React from 'react'

import type { TimerScope } from '@velaros/core/utils/TimerScope'

export function focusComposerTextareaNextFrame(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  timers: TimerScope
): void {
  timers.nextFrame(
    () => {
      textareaRef.current?.focus()
    },
    { label: 'chatInput.focus' }
  )
}

export function focusComposerTextareaWithCaretNextFrame(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  caretPosition: number,
  timers: TimerScope
): void {
  timers.nextFrame(
    () => {
      const textarea = textareaRef.current

      if (!textarea) {
        return
      }

      textarea.focus()
      textarea.setSelectionRange(caretPosition, caretPosition)
    },
    { label: 'chatInput.focusCaret' }
  )
}
