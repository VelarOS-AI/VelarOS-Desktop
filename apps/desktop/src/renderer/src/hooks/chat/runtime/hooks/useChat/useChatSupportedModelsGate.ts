import { useEffect } from 'react'
import { isBlank } from '@velaros-ai/core'
import { getModelProviderManifest, getVisibleProviderModels } from '@velaros-ai/core/constants/chat'
import type { ChatProviderId } from '@velaros-ai/core/types'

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
    setChatState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        const provider = session.selectedProvider ?? chatProvider
        if (provider === 'velar' && managedModel) {
          const selectedModel = session.selectedModel || (chatProvider === 'velar' ? chatModel : '')
          if (selectedModel === managedModel.defaultModel) return session

          didChange = true
          return {
            ...session,
            selectedModel: managedModel.defaultModel,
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
          supportedModels.has(session.selectedModel)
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
