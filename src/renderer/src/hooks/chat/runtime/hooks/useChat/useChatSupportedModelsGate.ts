import { useEffect } from 'react'

import { getModelProviderManifest, getVisibleProviderModels } from '@velaros/core/constants/chat'
import type { ChatProviderId } from '@velaros/core/types'

import { setChatState } from '@hooks/chat/runtime/models/chatStore'

export function useChatSupportedModelsGateEffect(params: {
  chatProvider: ChatProviderId
  isChatConfigReady: boolean
}): void {
  const { chatProvider, isChatConfigReady } = params

  useEffect(() => {
    if (!isChatConfigReady) return

    const supportedModels = new Set(
      getVisibleProviderModels(chatProvider, getModelProviderManifest(chatProvider).modelSuggestions)
    )

    setChatState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        const provider = session.selectedProvider ?? chatProvider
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
  }, [chatProvider, isChatConfigReady])
}
