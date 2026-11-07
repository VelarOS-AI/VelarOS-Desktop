import { type ConversationI18nContextValue } from '@velaros-ai/ui/conversation'

import { type I18nContextValue } from '@/i18n/core/i18n.shared'
import { type MessageKey } from '@/i18n/messages/index'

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
