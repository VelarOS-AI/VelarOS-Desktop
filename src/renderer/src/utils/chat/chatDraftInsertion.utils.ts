export const InsertChatDraftEventName = 'velaros:insert-chat-draft'

interface InsertChatDraftEventDetail {
  text?: any
  handled?: boolean
}

export function appendChatDraftText(currentValue: string, text: string): string {
  return currentValue.isBlank ? text : `${currentValue.trimEnd()}\n\n${text}`
}

/**
 * 派发一次「插入聊天草稿」事件；返回是否已有挂载中的 ChatInput 消费。
 * 跨页跳转（如设置页 → 聊天页）时输入框可能尚未挂载，调用方可据返回值重试。
 */
export function requestInsertChatDraft(text: string): boolean {
  const detail: InsertChatDraftEventDetail = { text, handled: false }
  window.dispatchEvent(new CustomEvent(InsertChatDraftEventName, { detail }))
  return detail.handled === true
}

export function claimInsertChatDraftText(event: Event): Nullable<string> {
  if (!(event instanceof CustomEvent)) return null

  const detail = event.detail as Nullable<InsertChatDraftEventDetail>
  if (!detail || detail.handled) return null

  const text = isString(detail.text) ? detail.text : ''
  if (text.isBlank) return null

  detail.handled = true
  return text
}
