import React, {
  useCallback,
  createContext,
  useContext,
} from 'react'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import {
  interpolate,
  readMessage,
  setTranslationKeyDebugMode,
  type I18nContextValue,
} from './i18n.shared'

const I18nContext = createContext<I18nContextValue | null>(null)

function I18nProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { locale, setLocale, debugFeaturesEnabled, showTranslationKeys } = useRendererPreferences()
  const translationKeyDebugEnabled = debugFeaturesEnabled && showTranslationKeys

  setTranslationKeyDebugMode(translationKeyDebugEnabled)

  const t = useCallback<I18nContextValue['t']>(
    (key, params) => interpolate(readMessage(locale, key), params),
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

function useI18n(): I18nContextValue {
  const context = useContext(I18nContext)

  if (!context) {
    throw new Error('useI18n must be used within I18nProvider')
  }

  return context
}

export { I18nProvider, useI18n }
