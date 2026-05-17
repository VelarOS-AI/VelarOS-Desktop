export const InsertChatDraftEventName = 'velaros:insert-chat-draft'

interface InsertChatDraftEventDetail {
  text?: unknown
  handled?: boolean
}

export function appendChatDraftText(currentValue: string, text: string): string {
  return currentValue.isBlank ? text : `${currentValue.trimEnd()}\n\n${text}`
}

export function claimInsertChatDraftText(event: Event): Nullable<string> {
  if (!(event instanceof CustomEvent)) {
    return null
  }

  const detail = event.detail as Nullable<InsertChatDraftEventDetail>
  if (!detail || detail.handled) {
    return null
  }

  const text = typeof detail.text === 'string' ? detail.text : ''
  if (text.isBlank) {
    return null
  }

  detail.handled = true
  return text
}
