import {
  BrowserChatPopoutWindowFrameName,
  ChatCommandConsoleWindowFrameName,
} from '@shared/constants/windows'

type InternalPopoutWindowKind = 'browser-chat' | 'command-console'

/**
 * `window.open` 的内部放行名单。
 *
 * 这里只认固定 frameName + about:blank；业务内容由现有 renderer 通过 portal 写入，
 * 任意 URL 即使冒用 frameName 也必须继续交给外部导航策略。
 */
function resolveInternalPopoutWindowKind(input: {
  frameName: string
  url: string
}): Nullable<InternalPopoutWindowKind> {
  if (input.url !== 'about:blank') return null
  if (input.frameName === BrowserChatPopoutWindowFrameName) return 'browser-chat'
  if (input.frameName === ChatCommandConsoleWindowFrameName) return 'command-console'
  return null
}

export { resolveInternalPopoutWindowKind }
export type { InternalPopoutWindowKind }
