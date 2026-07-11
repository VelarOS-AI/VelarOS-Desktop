import type { MutableRefObject } from 'react'

import {
  type ChatConfig,
  type ChatPromptFeatureId,
  type StreamTurnContextPayload,
} from '@velaros/core/types'

import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { type ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { recordPendingDisabledPromptFeatures } from '@hooks/chat/runtime/models/pendingDisabledPromptFeatures'
import { useMemoizedFn } from '@hooks/generic'

import { PromptFeaturesDisabledEventName, PromptFeaturesEnabledEventName } from './pure'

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
}): {
  syncFallbackRuntimeModel: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string
  ) => void
  emitPromptFeaturesEnabled: (
    features: ChatPromptFeatureId[],
    sessionId: string
  ) => void
  emitPromptFeaturesDisabled: (
    features: ChatPromptFeatureId[],
    sessionId: string
  ) => void
} {
  const { chatConfigRef } = params

  const syncFallbackRuntimeModel = useMemoizedFn(
    (
      runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
      sessionId: string
    ): void => {
      updateChatSession(sessionId, (session) =>
        applyRuntimeModelFallbackToSession({
          currentProvider: chatConfigRef.current.provider,
          runtimeModel,
          session,
        })
      )
    }
  )

  const emitPromptFeaturesEnabled = useMemoizedFn(
    (
      features: ChatPromptFeatureId[],
      sessionId: string
    ): void => {
      if (features.isEmpty) return

      window.dispatchEvent(
        new CustomEvent(PromptFeaturesEnabledEventName, {
          detail: {
            sessionId,
            promptFeatures: features,
          },
        })
      )
    }
  )

  const emitPromptFeaturesDisabled = useMemoizedFn(
    (features: ChatPromptFeatureId[], sessionId: string): void => {
      if (features.isEmpty) return

      // 双通道:window 事件只对当前活跃会话生效(桥按 sessionId 过滤);待办账本兜住
      // 非活跃会话(后台批准提案),用户切回时由 composer surface 消费并剥除草稿 feature。
      recordPendingDisabledPromptFeatures(sessionId, features)
      window.dispatchEvent(
        new CustomEvent(PromptFeaturesDisabledEventName, {
          detail: {
            sessionId,
            promptFeatures: features,
          },
        })
      )
    }
  )

  return { syncFallbackRuntimeModel, emitPromptFeaturesEnabled, emitPromptFeaturesDisabled }
}
