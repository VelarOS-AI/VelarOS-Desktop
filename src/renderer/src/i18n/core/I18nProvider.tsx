import React, {
  createContext,
  useCallback,
  useContext,
} from 'react'

import type { AppLocale } from '@velaros/core/types'

import { useRendererPreferences } from '@hooks/app/provider/appConfigContexts'

import {
  type I18nContextValue,
  setTranslationKeyDebugMode,
  translateMessage,
} from './i18n.shared'

const i18nContextHotData = import.meta.hot?.data as LooseOptional<{
  i18nContext?: React.Context<Nullable<I18nContextValue>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useI18n 指向不同实例。 */
const I18nContext =
  i18nContextHotData?.i18nContext ?? createContext<Nullable<I18nContextValue>>(null)

if (import.meta.hot) {
  import.meta.hot.data.i18nContext = I18nContext
}

function I18nProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale, setLocale, debugFeaturesEnabled, showTranslationKeys } = useRendererPreferences()
  const translationKeyDebugEnabled = debugFeaturesEnabled && showTranslationKeys

  setTranslationKeyDebugMode(translationKeyDebugEnabled)

  const t = useCallback<I18nContextValue['t']>(
    (key, params) => translateMessage(locale, key, params),
    [locale, translationKeyDebugEnabled]
  )
  const value: I18nContextValue = {
    locale,
    setLocale,
    t,
  }

  return (
    <I18nContext.Provider value={value}>
      {children}
    </I18nContext.Provider>
  )
}

/**
 * 固定 locale 的轻量 Provider：组件渲染测试与不挂偏好设置上下文的独立入口使用。
 * 不读 useRendererPreferences，setLocale 为 no-op。
 */
function StaticI18nProvider({
  locale = 'zh-CN',
  children,
}: {
  locale?: AppLocale
  children: React.ReactNode
}): React.ReactElement {
  const t = useCallback<I18nContextValue['t']>(
    (key, params) => translateMessage(locale, key, params),
    [locale]
  )

  return (
    <I18nContext.Provider value={{ locale, setLocale: async () => undefined, t }}>
      {children}
    </I18nContext.Provider>
  )
}

function useI18n(): I18nContextValue {
  const context = useContext(I18nContext)

  if (!context) {
    throw new RendererError('useI18n must be used within I18nProvider')
  }

  return context
}

export { I18nProvider, StaticI18nProvider, useI18n }
