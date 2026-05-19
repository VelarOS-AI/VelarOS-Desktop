import { useEffect } from 'react'
import type { Dispatch, SetStateAction } from 'react'

import { getModelProviderManifest, getVisibleProviderModels } from '@shared/constants/chat'
import type { ChatProviderId } from '@shared/types'
import type { ChatState } from '@hooks/chat/runtime/models/chatTypes'

export function useChatSupportedModelsGateEffect(params: {
  chatProvider: ChatProviderId
  isChatConfigReady: boolean
  setState: Dispatch<SetStateAction<ChatState>>
}): void {
  const { chatProvider, isChatConfigReady, setState } = params

  useEffect(() => {
    if (!isChatConfigReady) {
      return
    }

    const supportedModels = new Set(
      getVisibleProviderModels(chatProvider, getModelProviderManifest(chatProvider).modelSuggestions)
    )

    setState((prev) => {
      let didChange = false
      const sessions = prev.sessions.map((session) => {
        const provider = session.selectedProvider ?? chatProvider
        if (
          session.selectedModel.isBlank ||
          provider !== chatProvider ||
          supportedModels.has(session.selectedModel) ||
          provider === 'airjelly'
        ) {
          return session
        }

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
  }, [chatProvider, isChatConfigReady, setState])
}
