import type { MutableRefObject } from 'react'

import { getDefaultProviderRuntimeConfig } from '@shared/constants/chat'
import {
  type AgentProviderRuntimeConfig, type ChatConfig, type ChatPromptFeatureId, type StreamTurnContextPayload, } from '@shared/types'
import { type PersistStrategy } from '@hooks/chat/config/chatConfig.shared'
import { type ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'

import { PromptFeaturesEnabledEventName } from './pure'

export function useChatRuntimeModelSyncCallbacks(params: {
  chatConfigRef: MutableRefObject<ChatConfig>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  replaceConfig: (nextConfig: ChatConfig, options?: { persist?: PersistStrategy }) => Promise<void>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}): {
  syncFallbackRuntimeModel: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  emitPromptFeaturesEnabled: (features: ChatPromptFeatureId[], sessionId: string) => void
} {
  const { chatConfigRef, providerRuntimeConfigs, replaceConfig, updateSession } = params

  const syncFallbackRuntimeModel = useMemoizedFn(
    (runtimeModel: StreamTurnContextPayload['roleRuntimeModel'], sessionId: string): void => {
      if (!runtimeModel) {
        return
      }

      const currentConfig = chatConfigRef.current
      const shouldSyncAirJellyRuntimeModel =
        currentConfig.provider === 'airjelly' &&
        runtimeModel.provider === 'airjelly' &&
        !runtimeModel.model.isBlank &&
        runtimeModel.model !== currentConfig.model

      if (!runtimeModel.fallbackReason && !shouldSyncAirJellyRuntimeModel) {
        return
      }

      const needsProviderUpdate = currentConfig.provider !== runtimeModel.provider

      if (!needsProviderUpdate) {
        updateSession(sessionId, (session) =>
          session.selectedModel === runtimeModel.model
            ? session
            : {
                ...session,
                selectedModel: runtimeModel.model,
                contextView: null,
                contextViewStore: {
                  ...session.contextViewStore,
                  activeViewId: null,
                  views: [],
                },
                updatedAt: Date.now(),
              }
        )
        return
      }

      const runtimeConfig =
        providerRuntimeConfigs.find((item) => item.provider === runtimeModel.provider) ??
        getDefaultProviderRuntimeConfig(runtimeModel.provider)

      void replaceConfig(
        {
          ...currentConfig,
          provider: runtimeModel.provider,
          model: runtimeModel.model,
          apiKey: needsProviderUpdate ? runtimeConfig.apiKey : currentConfig.apiKey,
          baseURL: needsProviderUpdate ? runtimeConfig.baseURL : currentConfig.baseURL,
        },
        {
          persist: 'immediate',
        }
      )

      updateSession(sessionId, (session) =>
        session.selectedModel.isBlank
          ? session
            : {
                ...session,
                selectedModel: '',
                contextView: null,
                contextViewStore: {
                  ...session.contextViewStore,
                  activeViewId: null,
                  views: [],
                },
                updatedAt: Date.now(),
              }
      )
    }
  )

  const emitPromptFeaturesEnabled = useMemoizedFn((features: ChatPromptFeatureId[], sessionId: string): void => {
    if (features.isEmpty) {
      return
    }

    window.dispatchEvent(
      new CustomEvent(PromptFeaturesEnabledEventName, {
        detail: {
          sessionId,
          promptFeatures: features,
        },
      })
    )
  })

  return { syncFallbackRuntimeModel, emitPromptFeaturesEnabled }
}
