import { useEffect } from 'react'

import { getModelProviderManifest, getVisibleProviderModels } from '@velaros/core/constants/chat'
import type { ChatProviderId } from '@velaros/core/types'

import { setChatState } from '@hooks/chat/runtime/models/chatStore'
import { useCloudManagedModelConfig } from '@/runtime/account/CloudAccountContext'

export function useChatSupportedModelsGateEffect(params: {
  chatProvider: ChatProviderId
  chatModel: string
  isChatConfigReady: boolean
}): void {
  const { chatProvider, chatModel, isChatConfigReady } = params
  const managedModel = useCloudManagedModelConfig()

  useEffect(() => {
    if (!isChatConfigReady) return

    const supportedModels = new Set(
      getVisibleProviderModels(chatProvider, getModelProviderManifest(chatProvider).modelSuggestions)
    )
    const enabledVelarModels = new Set(
      managedModel?.models
        .filter((model) => model.enabled !== false && model.task !== 'embedding')
        .map((model) => model.id) ?? []
    )
    const fallbackVelarModel = enabledVelarModels.values().next().value as string | undefined

    setChatState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        const provider = session.selectedProvider ?? chatProvider
        if (provider === 'velar' && managedModel) {
          const selectedModel = session.selectedModel || (chatProvider === 'velar' ? chatModel : '')
          if (managedModel.enabled && enabledVelarModels.has(selectedModel)) return session

          didChange = true
          return {
            ...session,
            selectedModel: fallbackVelarModel ?? '',
            contextView: null,
            contextViewStore: {
              ...session.contextViewStore,
              activeViewId: null,
              views: [],
            },
          }
        }
        if (
          session.selectedModel.isBlank ||
          provider !== chatProvider ||
          supportedModels.has(session.selectedModel) ||
          provider === 'airjelly'
        ) return session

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
  }, [chatModel, chatProvider, isChatConfigReady, managedModel])
}
