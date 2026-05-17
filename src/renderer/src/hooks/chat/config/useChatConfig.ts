import React, { createContext, useContext } from 'react'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfigState } from '@hooks/chat/config/useChatConfigState'
import { useI18n } from '@/i18n'

import { type UseChatConfigReturn } from './chatConfig.shared'

const ChatConfigContext = createContext<Nullable<UseChatConfigReturn>>(null)

function ChatConfigProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const { t } = useI18n()
  const { modelProvider } = useSystemConfig()
  const { openRouter, providerRuntimeConfigs, setOpenRouterConfig, setProviderRuntimeConfig } =
    modelProvider
  const value = useChatConfigState({
    openRouter,
    providerRuntimeConfigs,
    setOpenRouterConfig,
    setProviderRuntimeConfig,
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
