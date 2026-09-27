import { useEffect } from 'react'

import { isBlank } from '@velaros-ai/core'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'

import {
  getDesktopModelProviderPreset,
  getDesktopVisibleProviderModels,
} from '@shared/model/DesktopModelCatalog'
import { setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import {
  getCloudManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseCloudManagedModelOptionValue,
} from '@/utils/model/modelOptions.utils'

export function useChatSupportedModelsGateEffect(params: {
  chatProvider: ChatProviderId
  chatModel: string
  isChatConfigReady: boolean
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
}): void {
  const { chatProvider, chatModel, isChatConfigReady, providerRuntimeConfigs } = params
  const managedModels = useCloudManagedModelConfigs()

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
        const providerPreset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
        if (providerPreset.managedByCloud) {
          const managedModel = managedModels.find((entry) => entry.providerId === provider)
          if (!managedModel?.enabled) return session
          const selectedModel =
            session.selectedModel || (chatProvider === provider ? chatModel : '')
          const useCase = getVelarManagedModelUseCase(session.space)
          const allowedModels = new Set(
            managedModel.providerId === 'velaros'
              ? managedModel.routePolicy.models
                  .filter(
                    (model) => model.status === 'available' && model.useCases.includes(useCase)
                  )
                  .map((model) => model.id)
              : managedModel.models
                  .filter((model) => model.status === 'available')
                  .map((model) => model.id)
          )
          if (allowedModels.has(selectedModel)) return session

          const nextSelectedModel = parseCloudManagedModelOptionValue(
            managedModel.providerId,
            getCloudManagedModelSelectionValue(managedModel, useCase, selectedModel)
          )
          if (!nextSelectedModel) return session
          if (nextSelectedModel === selectedModel) return session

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
  }, [chatModel, chatProvider, isChatConfigReady, managedModels, providerRuntimeConfigs])
}
