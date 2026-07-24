export const InsertChatDraftEventName = 'velaros:insert-chat-draft'

interface InsertChatDraftEventDetail {
  text?: any
  handled?: boolean
  replace?: boolean
}

export interface ClaimedChatDraftInsertion {
  text: string
  replace: boolean
}

/**
 * 派发一次「插入聊天草稿」事件；返回是否已有挂载中的 ChatInput 消费。
 * 跨页跳转（如设置页 → 聊天页）时输入框可能尚未挂载，调用方可据返回值重试。
 */
export function requestInsertChatDraft(text: string, options?: { replace?: boolean }): boolean {
  const detail: InsertChatDraftEventDetail = {
    text,
    handled: false,
    replace: options?.replace,
  }
  window.dispatchEvent(new CustomEvent(InsertChatDraftEventName, { detail }))
  return detail.handled === true
}

