import type React from 'react'

export function focusComposerTextareaNextFrame(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
): void {
  window.requestAnimationFrame(() => {
    textareaRef.current?.focus()
  })
}

export function focusComposerTextareaWithCaretNextFrame(
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
  caretPosition: number,
): void {
  window.requestAnimationFrame(() => {
    const textarea = textareaRef.current

    if (!textarea) {
      return
    }

    textarea.focus()
    textarea.setSelectionRange(caretPosition, caretPosition)
  })
}
