import {
  configureConversationTranslator,
  type ConversationI18nContextValue,
} from '@velaros-ai/ui/conversation'

import { type I18nContextValue, readMessageOrNull, translateMessage } from '@/i18n/core/i18n.shared'
import { type MessageKey } from '@/i18n/messages/index'

/**
 * 注入 conversation-ui 纯函数侧的 translator（与 React 侧 Provider 同源——都走 desktop 的
 * `translateMessage`）。模块级副作用：本模块被 I18nProvider 引入即注入一次，早于会话 UI 渲染。
 */
configureConversationTranslator({
  translate: (locale, key, params) => translateMessage(locale, key as MessageKey, params),
  lookupMessage: (locale, key) => readMessageOrNull(locale, key as MessageKey),
})

/**
 * 把 desktop 的 `useI18n()` 实现桥接成 conversation-ui 的窄本地化契约。
 * key 在注入点从 `string` 桥接回 desktop 的 `MessageKey`（解析后桥接，白名单 cast）。
 */
export function createDesktopConversationLocalization(
  i18n: I18nContextValue
): ConversationI18nContextValue {
  return {
    locale: i18n.locale,
    setLocale: i18n.setLocale,
    t: (key, params) => i18n.t(key as MessageKey, params),
  }
}
