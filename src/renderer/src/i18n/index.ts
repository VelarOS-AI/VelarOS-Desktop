/** 国际化 Provider 与 hooks 的导出入口。 */
export {
  interpolate,
  isTranslationKeyDebugModeEnabled,
  readMessage,
  setTranslationKeyDebugMode,
  translateMessage,
} from './core/i18n.shared'
export type { I18nContextValue, TranslateParams } from './core/i18n.shared'
export { I18nProvider, useI18n } from './core/I18nProvider'
export { messages } from './messages'
export type { MessageKey } from './messages'
