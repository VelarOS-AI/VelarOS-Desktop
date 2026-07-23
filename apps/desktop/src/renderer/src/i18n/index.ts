/** 国际化 Provider 与 hooks 的导出入口。 */
export type { I18nContextValue, TranslateParams } from './core/i18n.shared'
export {
  interpolate,
  isTranslationKeyDebugModeEnabled,
  readMessage,
  readMessageOrNull,
  setTranslationKeyDebugMode,
  translateMessage,
} from './core/i18n.shared'
export { I18nProvider, StaticI18nProvider, useI18n } from './core/I18nProvider'
export type { MessageKey } from './messages'
export { messages } from './messages'
