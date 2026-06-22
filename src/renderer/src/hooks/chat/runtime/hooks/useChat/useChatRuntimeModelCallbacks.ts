import type { MutableRefObject } from 'react'

import {
  type ChatConfig,
  type ChatPromptFeatureId,
  type StreamTurnContextPayload,
} from '@velaros/core/types'

import { type ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { updateSessionWorkspaceContextProjection } from '@hooks/chat/state/session/chatSessionState'
import { useMemoizedFn } from '@hooks/generic'

import { PromptFeaturesEnabledEventName } from './pure'

export function applyRuntimeModelFallbackToSession({
  currentProvider,
  runtimeModel,
  session,
}: {
  currentProvider: ChatConfig['provider']
  runtimeModel: StreamTurnContextPayload['roleRuntimeModel']
  session: ChatSession
}): ChatSession {
  if (!runtimeModel) return session

  const selectedProvider = runtimeModel.provider === currentProvider ? null : runtimeModel.provider
  if (session.selectedProvider === selectedProvider && session.selectedModel === runtimeModel.model)
    return session

  return {
    ...session,
    selectedProvider,
    selectedModel: runtimeModel.model,
    contextView: null,
    contextViewStore: {
      ...session.contextViewStore,
      activeViewId: null,
      views: [],
    },
    updatedAt: Date.now(),
  }
}

export function useChatRuntimeModelSyncCallbacks(params: {
  chatConfigRef: MutableRefObject<ChatConfig>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}): {
  syncFallbackRuntimeModel: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ) => void
  emitPromptFeaturesEnabled: (
    features: ChatPromptFeatureId[],
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ) => void
} {
  const { chatConfigRef, updateSession } = params

  const syncFallbackRuntimeModel = useMemoizedFn(
    (
      runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
      sessionId: string,
      workspaceContextId?: LooseOptional<string>
    ): void => {
      updateSession(sessionId, (session) => {
        const applyFallback = (targetSession: ChatSession): ChatSession =>
          applyRuntimeModelFallbackToSession({
            currentProvider: chatConfigRef.current.provider,
            runtimeModel,
            session: targetSession,
          })

        const normalizedWorkspaceContextId = workspaceContextId?.trim()
        return normalizedWorkspaceContextId
          ? updateSessionWorkspaceContextProjection(session, normalizedWorkspaceContextId, applyFallback)
          : applyFallback(session)
      })
    }
  )

  const emitPromptFeaturesEnabled = useMemoizedFn(
    (
      features: ChatPromptFeatureId[],
      sessionId: string,
      workspaceContextId?: LooseOptional<string>
    ): void => {
      if (features.isEmpty) return

      window.dispatchEvent(
        new CustomEvent(PromptFeaturesEnabledEventName, {
          detail: {
            sessionId,
            workspaceContextId: workspaceContextId?.trim() || null,
            promptFeatures: features,
          },
        })
      )
    }
  )

  return { syncFallbackRuntimeModel, emitPromptFeaturesEnabled }
}
