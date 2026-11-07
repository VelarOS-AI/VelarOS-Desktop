import type { ConversationTranslator } from '@velaros-ai/ui/conversation'

import { readMessageOrNull, translateMessage } from '@/i18n/core/i18n.shared'
import type { MessageKey } from '@/i18n/messages'
/** 纯模型测试显式传入 Desktop 文案端口，不配置跨用例的可变全局实例。 */
export const desktopConversationTranslator: ConversationTranslator = {
  translate: (locale, key, params) => translateMessage(locale, key as MessageKey, params),
  lookupMessage: (locale, key) => readMessageOrNull(locale, key as MessageKey),
}
