import { type ChatPromptFeatureId } from '@velaros-ai/agent/protocol'
import { isEmpty } from '@velaros-ai/core'

import { filterDesktopPromptFeaturesForScope } from '@shared/capabilities/DesktopPromptFeatures'
import { updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { useMemoizedFn } from '@hooks/generic'

import { PromptFeaturesEnabledEventName } from './pure'

export interface ChatPromptFeatureCallbacks {
  emitPromptFeaturesEnabled: (features: ChatPromptFeatureId[], sessionId: string) => void
}

/**
 * 域：宿主对**执行模式（prompt features）开启**的广播——工具结果宣告开启某模式时，
 * 把它同步进会话粘性值，并通知正在渲染的输入框。
 *
 * ## 为什么要写两处（会话粘性 + window 事件）
 *  - **会话粘性值**是 send 省略 `promptFeatures` 时的回落源；只发事件不改粘性，下一轮
 *    hook send 省略该字段时会回落到旧值，把刚开启的模式吞掉。
 *  - **window 事件**让当前活跃会话的输入框立刻反映开关（桥按 sessionId 过滤）。
 *
 * 空集合直接返回：广播一次空开关会让消费方误以为发生了模式变更。
 */
export function useChatPromptFeatureCallbacks(): ChatPromptFeatureCallbacks {
  const emitPromptFeaturesEnabled = useMemoizedFn(
    (features: ChatPromptFeatureId[], sessionId: string): void => {
      if (isEmpty(features)) return

      updateChatSession(sessionId, (session) => ({
        ...session,
        promptFeatures: filterDesktopPromptFeaturesForScope(
          [...session.promptFeatures, ...features],
          session.space
        ),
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

  return { emitPromptFeaturesEnabled }
}
