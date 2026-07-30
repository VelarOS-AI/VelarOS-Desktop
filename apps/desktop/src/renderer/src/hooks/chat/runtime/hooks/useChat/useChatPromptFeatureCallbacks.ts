import { isEmpty } from '@velaros-ai/core'
import { normalizePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import { type ChatPromptFeatureId } from '@velaros-ai/core/types'

import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { recordPendingDisabledPromptFeatures } from '@hooks/chat/runtime/models/pendingDisabledPromptFeatures'
import { useMemoizedFn } from '@hooks/generic'

import { PromptFeaturesDisabledEventName, PromptFeaturesEnabledEventName } from './pure'

export interface ChatPromptFeatureCallbacks {
  emitPromptFeaturesEnabled: (features: ChatPromptFeatureId[], sessionId: string) => void
  emitPromptFeaturesDisabled: (features: ChatPromptFeatureId[], sessionId: string) => void
}

/**
 * 域：宿主对**执行模式（prompt features）开关**的广播——工具结果宣告开/关某模式时，
 * 把它同步进会话粘性值，并通知正在渲染的输入框。
 *
 * ## 为什么每次都要写两处（会话粘性 + 事件/账本）
 *  - **会话粘性值**是 send 省略 `promptFeatures` 时的回落源。只发事件不改粘性，下一轮 hook send
 *    省略该字段时会把刚被关停的模式**复活**，破坏「方案批准后下轮自动退出」的一次性语义。
 *  - **window 事件**只对当前活跃会话有效（桥按 sessionId 过滤）；后台会话（如后台批准提案）
 *    靠 `recordPendingDisabledPromptFeatures` 的待办账本兜住，用户切回时由 composer 消费并剥除
 *    草稿 feature。只留其一 = 要么当前会话不更新，要么后台会话永远漏掉。
 *
 * 空集合直接返回：广播一次空开关会让消费方误以为发生了模式变更。
 */
export function useChatPromptFeatureCallbacks(): ChatPromptFeatureCallbacks {
  const emitPromptFeaturesEnabled = useMemoizedFn(
    (features: ChatPromptFeatureId[], sessionId: string): void => {
      if (isEmpty(features)) return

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

      recordPendingDisabledPromptFeatures(sessionId, features)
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

  return { emitPromptFeaturesEnabled, emitPromptFeaturesDisabled }
}
