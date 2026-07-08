/**
 * 记忆桥接（从 useChat Provider 拆出）：
 *  - 后台记忆任务完成 → 向对应会话追加记忆保存卡片；
 *  - 会话满足条件时发起自动记忆后台任务（首轮水合只登记基线，不补发历史）。
 */
import { useEffect, useRef } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@velaros/core/types'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { updateChatSession, useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import {
  appendMemorySaveCardToSession,
  buildAutoMemoryRequestPlan,
  buildPostRunSummaryMemoryRequestPlan,
} from './pure'

const log = Log.tag('use-chat-memory-bridge')

export function useMemoryBackgroundJobSubscription(
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
): void {
  useEffect(() => {
    let disposed = false
    let unsubscribe: () => void = () => {}

    void import('@hooks/chat/messages/memoryBackgroundJobFinishedRegistry').then((module) => {
      if (disposed) return

      unsubscribe = module.memoryBackgroundJobFinishedRegistry.subscribeAll((event) => {
        appendMemorySaveCard(event)
      })
    })

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [appendMemorySaveCard])
}

export interface ChatMemoryBridge {
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
}

export function useChatMemoryBridge(): ChatMemoryBridge {
  const autoMemoryEnabled = useSystemConfig().advancedRuntime.config.autoMemoryEnabled
  const isDiskSessionHydrated = useChatStore((state) => state.diskSessionHydrated)
  const sessions = useChatStore((state) => state.chat.sessions)
  const autoMemoryAttemptedKeysRef = useRef(new Set<string>())
  const autoMemoryHydratedRef = useRef(false)

  const appendMemorySaveCard = useMemoizedFn((event: MemoryBackgroundJobFinishedEvent): void => {
    updateChatSession(event.input.sessionId, (session) =>
      appendMemorySaveCardToSession(session, event)
    )
  })

  useMemoryBackgroundJobSubscription(appendMemorySaveCard)

  useEffect(() => {
    if (!isDiskSessionHydrated) return
    if (!autoMemoryEnabled) return

    if (!autoMemoryHydratedRef.current) {
      for (const session of sessions) {
        for (const plan of buildAutomaticMemoryRequestPlans(session)) {
          autoMemoryAttemptedKeysRef.current.add(plan.key)
        }
      }
      autoMemoryHydratedRef.current = true
      return
    }

    for (const session of sessions) {
      for (const plan of buildAutomaticMemoryRequestPlans(session)) {
        if (autoMemoryAttemptedKeysRef.current.has(plan.key)) {
          continue
        }

        autoMemoryAttemptedKeysRef.current.add(plan.key)
        void rendererIpc.chat.createMemoryFromChatQaBackground(plan.input).catch((error) => {
          log.warn('自动记忆后台任务创建失败', { error })
        })
      }
    }
  }, [autoMemoryEnabled, isDiskSessionHydrated, sessions])

  return { appendMemorySaveCard }
}

function buildAutomaticMemoryRequestPlans(
  session: Parameters<typeof buildAutoMemoryRequestPlan>[0]
): Array<NonNullable<ReturnType<typeof buildAutoMemoryRequestPlan>>> {
  const plans = [
    buildPostRunSummaryMemoryRequestPlan(session),
    buildAutoMemoryRequestPlan(session),
  ].filter(isPresent)
  const seenAssistantMessageIds = new Set<string>()

  return plans.filter((plan) => {
    const assistantMessageId = plan.input.assistantMessageId
    if (seenAssistantMessageIds.has(assistantMessageId)) return false

    seenAssistantMessageIds.add(assistantMessageId)
    return true
  })
}
