import {
  BrowserChatPopoutWindowFrameName,
  ChatCommandConsoleWindowFrameName,
  isLinkedChatPopoutWindowFrameName,
} from '@shared/constants/windows'

type InternalPopoutWindowKind = 'linked-chat' | 'command-console'

/**
 * `window.open` 的内部放行名单。
 *
 * 这里只认受限的 linked-chat 命名空间或固定命令台 frameName，并且初始地址必须是
 * about:blank；业务内容由现有 renderer 通过 portal 写入，任意 URL 即使冒用 frameName
 * 也必须继续交给外部导航策略。
 */
function resolveInternalPopoutWindowKind(input: {
  frameName: string
  url: string
}): Nullable<InternalPopoutWindowKind> {
  if (input.url !== 'about:blank') return null
  if (input.frameName === BrowserChatPopoutWindowFrameName) return 'linked-chat'
  if (isLinkedChatPopoutWindowFrameName(input.frameName)) return 'linked-chat'
  if (input.frameName === ChatCommandConsoleWindowFrameName) return 'command-console'
  return null
}

export { resolveInternalPopoutWindowKind }
export type { InternalPopoutWindowKind }
