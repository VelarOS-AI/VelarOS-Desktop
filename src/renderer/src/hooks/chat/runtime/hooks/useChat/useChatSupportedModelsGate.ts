import { useEffect } from 'react'
import type { ChatConfig } from '@velaros/ipc'

import { isBlank } from '@velaros-ai/velaros/core'
import type { AgentProviderRuntimeConfig } from '@velaros-ai/velaros/model/contracts'

import {
  getDesktopVisibleProviderModels,
  listDesktopModelProviderPresets,
} from '@shared/DesktopModelCatalog'
import { setChatState } from '@/hooks/chat/runtime/models/chatStore'
import { useCloudManagedModelConfigs } from '@/runtime/account/CloudAccountContext'
import {
  getCloudManagedModelSelectionValue,
  getVelarManagedModelUseCase,
  parseCloudManagedModelOptionValue,
} from '@/utils/model/modelOptions.utils'

export function useChatSupportedModelsGateEffect(params: {
  config: Nullable<ChatConfig>
  isProviderDirectoryReady: boolean
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
}): void {
  const { config, isProviderDirectoryReady, providerRuntimeConfigs } = params
  const managedModels = useCloudManagedModelConfigs()

  useEffect(() => {
    if (!isProviderDirectoryReady) return

    const chatProvider = config?.provider
    const chatModel = config?.model ?? ''
    const presets = listDesktopModelProviderPresets(providerRuntimeConfigs)
    const chatProviderPreset = presets.find((preset) => preset.id === chatProvider)
    const supportedModels = new Set(
      chatProviderPreset?.adapterKind === 'provider-script'
        ? getDesktopVisibleProviderModels(
            chatProviderPreset.id,
            chatProviderPreset.modelSuggestions,
            providerRuntimeConfigs
          )
        : []
    )
    setChatState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        const provider = session.selectedProvider ?? chatProvider
        const providerPreset = presets.find((preset) => preset.id === provider)
        if (!providerPreset) return session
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
          }
        }
        if (
          isBlank(session.selectedModel) ||
          provider !== chatProvider ||
          chatProviderPreset?.adapterKind !== 'provider-script' ||
          supportedModels.has(session.selectedModel)
        )
          return session

        didChange = true
        return {
          ...session,
          selectedModel: '',
        }
      })

      return didChange
        ? {
            ...prev,
            sessions,
          }
        : prev
    })
  }, [config, isProviderDirectoryReady, managedModels, providerRuntimeConfigs])
}
