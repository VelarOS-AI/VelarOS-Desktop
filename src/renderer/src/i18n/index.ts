/** 国际化 Provider 与 hooks 的导出入口。 */
export { translateAppErrorMessage } from './core/errorMessage'
export type { I18nContextValue, TranslateParams } from './core/i18n.shared'
export {
  interpolate,
  isTranslationKeyDebugModeEnabled,
  readMessage,
  readMessageOrNull,
  setTranslationKeyDebugMode,
  translateMessage,
} from './core/i18n.shared'
export { useI18n } from './core/I18nContext'
export type { MessageKey } from './messages'
export { messages } from './messages'
