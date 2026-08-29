import { useEffect } from 'react'
import { isBlank } from '@velaros-ai/core'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'

import {
  getDesktopModelProviderPreset,
  getDesktopVisibleProviderModels,
} from '@shared/model/DesktopModelCatalog'
import { setChatState } from '@hooks/chat/runtime/models/chatStore'
import {
  getVelarManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseVelarManagedModelOptionValue,
} from '@utils/model/modelOptions.utils'
import { useCloudManagedModelConfig } from '@/runtime/account/CloudAccountContext'

export function useChatSupportedModelsGateEffect(params: {
  chatProvider: ChatProviderId
  chatModel: string
  isChatConfigReady: boolean
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
}): void {
  const { chatProvider, chatModel, isChatConfigReady, providerRuntimeConfigs } = params
  const managedModel = useCloudManagedModelConfig()

  useEffect(() => {
    if (!isChatConfigReady) return

    const chatProviderPreset = getDesktopModelProviderPreset(chatProvider, providerRuntimeConfigs)
    const supportedModels = new Set(
      chatProviderPreset.adapterKind === 'provider-script'
        ? getDesktopVisibleProviderModels(
            chatProvider,
            chatProviderPreset.modelSuggestions,
            providerRuntimeConfigs
          )
        : []
    )
    setChatState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        const provider = session.selectedProvider ?? chatProvider
        if (provider === 'velar' && managedModel) {
          const selectedModel = session.selectedModel || (chatProvider === 'velar' ? chatModel : '')
          const useCase = getVelarManagedModelUseCase(session.space)
          const allowedModels = new Set(
            managedModel.routePolicy.models
              .filter((model) => model.useCases.includes(useCase))
              .map((model) => model.id)
          )
          if (allowedModels.has(selectedModel)) return session

          const nextSelectedModel = parseVelarManagedModelOptionValue(
            getVelarManagedModelSelectionValue(managedModel, useCase, selectedModel)
          )
          if (!nextSelectedModel || nextSelectedModel === selectedModel) return session

          didChange = true
          return {
            ...session,
            selectedModel: nextSelectedModel,
            contextView: null,
            contextViewStore: {
              ...session.contextViewStore,
              activeViewId: null,
              views: [],
            },
          }
        }
        if (
          isBlank(session.selectedModel) ||
          provider !== chatProvider ||
          chatProviderPreset.adapterKind !== 'provider-script' ||
          supportedModels.has(session.selectedModel)
        )
          return session

        didChange = true
        return {
          ...session,
          selectedModel: '',
          contextView: null,
          contextViewStore: {
            ...session.contextViewStore,
            activeViewId: null,
            views: [],
          },
        }
      })

      return didChange
        ? {
            ...prev,
            sessions,
          }
        : prev
    })
  }, [chatModel, chatProvider, isChatConfigReady, managedModel, providerRuntimeConfigs])
}
