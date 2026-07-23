import { createContext, type ReactElement, type ReactNode, useContext } from 'react'

import type { AppLocale } from '@velaros/core/types'

/**
 * 会话渲染门面的窄本地化契约（镜像 @velaros/workbench 的 WorkbenchLocalizationProvider 先例）。
 *
 * conversation-ui 不直依 desktop 的 `@/i18n`（那里挂着上百条 message key 与偏好设置耦合）——
 * 包只声明「locale + t(key) + setLocale」三成员的注入面，key 类型收为 `string`（消费方在注入点
 * 用桥接 cast 对齐自己的 MessageKey 目录）。desktop 在 I18nProvider 处注入其现有 `useI18n()` 实现。
 */
export type ConversationMessageKey = string

export interface ConversationTranslateParams {
  [key: string]: string | number
}

export interface ConversationI18nContextValue {
  locale: AppLocale
  setLocale: (locale: AppLocale) => Promise<void>
  t: (key: ConversationMessageKey, params?: ConversationTranslateParams) => string
}

const ConversationLocalizationContext = createContext<Nullable<ConversationI18nContextValue>>(null)

export function ConversationLocalizationProvider({
  children,
  value,
}: {
  children: ReactNode
  value: ConversationI18nContextValue
}): ReactElement {
  return (
    <ConversationLocalizationContext.Provider value={value}>
      {children}
    </ConversationLocalizationContext.Provider>
  )
}

export function useConversationI18n(): ConversationI18nContextValue {
  const context = useContext(ConversationLocalizationContext)
  if (!context) {
    throw new Error('useConversationI18n must be used within ConversationLocalizationProvider')
  }
  return context
}
