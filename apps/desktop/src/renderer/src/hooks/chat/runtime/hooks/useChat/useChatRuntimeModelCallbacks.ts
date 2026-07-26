import { isEmpty } from '@velaros-ai/core'
import { normalizePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import { type ChatPromptFeatureId, type StreamTurnContextPayload } from '@velaros-ai/core/types'
import type { MutableRefObject } from 'react'

import { type ChatConfig } from '@velaros/ipc'

import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { type ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { recordPendingDisabledPromptFeatures } from '@hooks/chat/runtime/models/pendingDisabledPromptFeatures'
import { useMemoizedFn } from '@hooks/generic'
import { projectModelChatProviderId } from '@/runtime/conversation/projectProductConversationForUi'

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

  const selectedProvider =
    runtimeModel.provider === currentProvider
      ? null
      : projectModelChatProviderId(runtimeModel.provider)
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
      if (isEmpty(features)) return

      // 会话执行模式粘性与草稿同步开启，后续 send 省略 promptFeatures 时回落值保持一致。
      updateChatSession(sessionId, (session) => ({
        ...session,
        promptFeatures: normalizePromptFeatures([...session.promptFeatures, ...features]),
      }))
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
      if (isEmpty(features)) return

      // 双通道:window 事件只对当前活跃会话生效(桥按 sessionId 过滤);待办账本兜住
      // 非活跃会话(后台批准提案),用户切回时由 composer surface 消费并剥除草稿 feature。
      recordPendingDisabledPromptFeatures(sessionId, features)
      // 同步剥除会话粘性值:否则 hook 下一轮省略 config 时回落会复活刚被宿主关停的模式,
      // 破坏「方案批准后下轮自动退出」的一次性语义。
      const disabled = new Set(features)
      updateChatSession(sessionId, (session) => ({
        ...session,
        promptFeatures: session.promptFeatures.filter((feature) => !disabled.has(feature)),
      }))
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
