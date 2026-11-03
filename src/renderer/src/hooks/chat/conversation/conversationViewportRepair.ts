import { isEmpty, isNull } from '@velaros-ai/velaros/core'

/** 只修复内容已全部落到视口上方的空白，不改变仍在阅读消息的视口。 */
export function resolveEmptyConversationScroll(input: {
  scrollTop: number
  viewportTop: number
  viewportHeight: number
  lastMessageBottom: number
}): Nullable<number> {
  const { scrollTop, viewportTop, viewportHeight, lastMessageBottom } = input
  if (viewportHeight <= 0 || scrollTop <= 0 || lastMessageBottom > viewportTop) return null
  return Math.max(0, scrollTop + lastMessageBottom - viewportTop - viewportHeight / 2)
}

export function repairEmptyConversationViewport(element: HTMLElement): void {
  const messages = element.querySelectorAll<HTMLElement>('[data-message-id]')
  // 折叠中的子消息仍在 DOM；只考虑真正有布局的消息。
  const visible = Array.from(messages).filter((message) => message.getClientRects().length > 0)
  if (isEmpty(visible)) return
  const lastMessageBottom = Math.max(
    ...visible.map((message) => message.getBoundingClientRect().bottom)
  )
  const next = resolveEmptyConversationScroll({
    scrollTop: element.scrollTop,
    viewportTop: element.getBoundingClientRect().top,
    viewportHeight: element.clientHeight,
    lastMessageBottom,
  })
  if (isNull(next)) return
  element.style.removeProperty('--velar-scroll-clamp-guard')
  element.scrollTo({ top: next, behavior: 'instant' })
}
