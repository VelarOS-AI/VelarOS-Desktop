import React, { createContext, useContext } from 'react'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfigState } from '@/hooks/chat/config/useChatConfigState'
import { useI18n } from '@/i18n/core/I18nContext'

import { type UseChatConfigReturn } from './chatConfig.shared'

const chatConfigContextHotData = import.meta.hot?.data as LooseOptional<{
  chatConfigContext?: React.Context<Nullable<UseChatConfigReturn>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useChatConfig 指向不同实例。 */
const ChatConfigContext =
  chatConfigContextHotData?.chatConfigContext ?? createContext<Nullable<UseChatConfigReturn>>(null)

if (import.meta.hot) {
  import.meta.hot.data.chatConfigContext = ChatConfigContext
}

function ChatConfigProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { t } = useI18n()
  const { modelProvider } = useAppConfig()
  const {
    isReady: providerRuntimeConfigsReady,
    openRouter,
    providerRuntimeConfigs,
    setOpenRouterConfig,
  } = modelProvider
  const value = useChatConfigState({
    providerRuntimeConfigsReady,
    openRouter,
    providerRuntimeConfigs,
    setOpenRouterConfig,
    t,
  })

  return React.createElement(ChatConfigContext.Provider, { value }, children)
}

function useChatConfig(): UseChatConfigReturn {
  const context = useContext(ChatConfigContext)

  if (!context) {
    throw new RendererError('useChatConfig must be used within ChatConfigProvider')
  }

  return context
}

export { ChatConfigProvider, useChatConfig }
