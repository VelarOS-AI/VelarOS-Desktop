import { createContext, useContext } from 'react'
import type React from 'react';

import type { I18nContextValue } from './i18n.shared'

const i18nContextHotData = import.meta.hot?.data as LooseOptional<{
  i18nContext?: React.Context<Nullable<I18nContextValue>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useI18n 指向不同实例。 */
const I18nContext =
  i18nContextHotData?.i18nContext ?? createContext<Nullable<I18nContextValue>>(null)

if (import.meta.hot) {
  import.meta.hot.data.i18nContext = I18nContext
}

function useI18n(): I18nContextValue {
  const context = useContext(I18nContext)

  if (!context) {
    throw new RendererError('useI18n must be used within I18nProvider')
  }

  return context
}

export { I18nContext, useI18n }
