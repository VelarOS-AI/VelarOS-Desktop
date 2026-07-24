
import React, { createContext, useCallback, useContext, useMemo } from 'react'

import {
  ConversationActionPortProvider,
  ConversationBlockHooksProvider,
  ConversationRenderSlotsProvider,
} from '@velaros/conversation-ui'
import { ConversationLocalizationProvider } from '@velaros/conversation-ui/i18n'
import type { AppLocale } from '@velaros/core/types'
import {
  type UiLocalizationMessages,
  UiLocalizationProvider,
} from '@velaros/ui/i18n/UiLocalizationProvider'
import { WorkbenchLocalizationProvider } from '@velaros/workbench/i18n'

import { useRendererPreferences } from '@hooks/app/provider/appConfigContexts'
import { createDesktopConversationLocalization } from '@/runtime/conversation/createDesktopConversationLocalization'
import { desktopConversationActionPort } from '@/runtime/conversation/desktopConversationActionPort'
import { desktopConversationBlockHooks } from '@/runtime/conversation/desktopConversationBlockHooks'
import { desktopConversationRenderSlots } from '@/runtime/conversation/desktopConversationRenderSlots'
import { createDesktopWorkbenchLocalization } from '@/runtime/workbench/createDesktopWorkbenchLocalization'

import { type I18nContextValue, setTranslationKeyDebugMode, translateMessage } from './i18n.shared'

const i18nContextHotData = import.meta.hot?.data as LooseOptional<{
  i18nContext?: React.Context<Nullable<I18nContextValue>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useI18n 指向不同实例。 */
const I18nContext =
  i18nContextHotData?.i18nContext ?? createContext<Nullable<I18nContextValue>>(null)

if (import.meta.hot) {
  import.meta.hot.data.i18nContext = I18nContext
}

function createUiLocalizationMessages(
  locale: AppLocale,
  t: I18nContextValue['t']
): UiLocalizationMessages {
  return {
    breadcrumb: t('common.breadcrumb'),
    calendar: t('common.calendar'),
    calendarRange: t('common.calendarRange'),
    chooseDate: t('common.chooseDate'),
    chooseDateRange: t('common.chooseDateRange'),
    chooseTime: t('common.chooseTime'),
    clear: t('common.clear'),
    closeDialog: t('common.closeDialog'),
    datePlaceholder: t('common.datePlaceholder'),
    dateRangePlaceholder: t('common.dateRangePlaceholder'),
    dismiss: t('common.dismiss'),
    hour: t('common.hour'),
    hourOption: (value) => t('common.hourOption', { value }),
    loading: t('common.loading'),
    localeCode: locale,
    minute: t('common.minute'),
    minuteOption: (value) => t('common.minuteOption', { value }),
    progressPercent: (percent) => t('common.progressPercent', { percent }),
    remove: t('common.remove'),
    selectAllOnPage: t('common.selectAllOnPage'),
    selectRow: t('common.selectRow'),
    today: t('common.today'),
  }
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
  const workbenchLocalization = useMemo(
    () => createDesktopWorkbenchLocalization({ locale, setLocale, t }),
    [locale, setLocale, t]
  )
  const conversationLocalization = useMemo(
    () => createDesktopConversationLocalization({ locale, setLocale, t }),
    [locale, setLocale, t]
  )
  const uiLocalizationMessages = useMemo(() => createUiLocalizationMessages(locale, t), [locale, t])

  return (
    <I18nContext.Provider value={value}>
      <WorkbenchLocalizationProvider value={workbenchLocalization}>
        <ConversationLocalizationProvider value={conversationLocalization}>
          <ConversationRenderSlotsProvider slots={desktopConversationRenderSlots}>
            <ConversationBlockHooksProvider value={desktopConversationBlockHooks}>
              <ConversationActionPortProvider value={desktopConversationActionPort}>
                <UiLocalizationProvider messages={uiLocalizationMessages}>
                  {children}
                </UiLocalizationProvider>
              </ConversationActionPortProvider>
            </ConversationBlockHooksProvider>
          </ConversationRenderSlotsProvider>
        </ConversationLocalizationProvider>
      </WorkbenchLocalizationProvider>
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
  const uiLocalizationMessages = useMemo(() => createUiLocalizationMessages(locale, t), [locale, t])
  const value: I18nContextValue = { locale, setLocale: async () => undefined, t }
  const workbenchLocalization = useMemo(
    () => createDesktopWorkbenchLocalization({
      locale,
      setLocale: async () => undefined,
      t,
    }),
    [locale, t]
  )
  const conversationLocalization = useMemo(
    () => createDesktopConversationLocalization({ locale, setLocale: async () => undefined, t }),
    [locale, t]
  )

  return (
    <I18nContext.Provider value={value}>
      <WorkbenchLocalizationProvider value={workbenchLocalization}>
        <ConversationLocalizationProvider value={conversationLocalization}>
          <ConversationRenderSlotsProvider slots={desktopConversationRenderSlots}>
            <ConversationBlockHooksProvider value={desktopConversationBlockHooks}>
              <ConversationActionPortProvider value={desktopConversationActionPort}>
                <UiLocalizationProvider messages={uiLocalizationMessages}>
                  {children}
                </UiLocalizationProvider>
              </ConversationActionPortProvider>
            </ConversationBlockHooksProvider>
          </ConversationRenderSlotsProvider>
        </ConversationLocalizationProvider>
      </WorkbenchLocalizationProvider>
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
