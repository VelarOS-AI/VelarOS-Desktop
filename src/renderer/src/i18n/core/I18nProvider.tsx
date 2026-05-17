import React, {
  createContext,
  useCallback,
  useContext,
} from 'react'

import { useRendererPreferences } from '@hooks/app/provider/appConfigContexts'

import {
  type I18nContextValue,
  setTranslationKeyDebugMode,
  translateMessage,
} from './i18n.shared'

const I18nContext = createContext<Nullable<I18nContextValue>>(null)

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

function useI18n(): I18nContextValue {
  const context = useContext(I18nContext)

  if (!context) {
    throw new RendererError('useI18n must be used within I18nProvider')
  }

  return context
}

export { I18nProvider, useI18n }
