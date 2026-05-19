import type { MutableRefObject } from 'react'

import {
  type ChatConfig, type ChatPromptFeatureId, type StreamTurnContextPayload, } from '@shared/types'
import { type ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'

import { PromptFeaturesEnabledEventName } from './pure'

export function useChatRuntimeModelSyncCallbacks(params: {
  chatConfigRef: MutableRefObject<ChatConfig>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}): {
  syncFallbackRuntimeModel: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  emitPromptFeaturesEnabled: (features: ChatPromptFeatureId[], sessionId: string) => void
} {
  const { chatConfigRef, updateSession } = params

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

      updateSession(sessionId, (session) =>
        session.selectedProvider ===
          (runtimeModel.provider === currentConfig.provider ? null : runtimeModel.provider) &&
        session.selectedModel === runtimeModel.model
          ? session
          : {
              ...session,
              selectedProvider:
                runtimeModel.provider === currentConfig.provider ? null : runtimeModel.provider,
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
