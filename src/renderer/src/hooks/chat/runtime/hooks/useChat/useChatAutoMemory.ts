/**
 * 自动记忆关注点：订阅后台记忆任务完成事件并把「记忆卡片」追加进对应助手消息，
 * 同时在磁盘水合后扫描已完成问答窗口、触发后台记忆抽取。
 * 从 ChatProvider 抽出，使 Provider 退化为装配层。
 */
import { useEffect, useRef } from 'react'

import type { MemoryBackgroundJobFinishedEvent } from '@velaros/core/types'

import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { useMemoizedFn } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { buildAutoMemoryRequestPlan, buildMemorySaveCardBlock } from './pure'

const log = Log.tag('use-chat-auto-memory')

export interface UseChatAutoMemoryParams {
  state: ChatState
  isDiskSessionHydrated: boolean
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
}

export interface UseChatAutoMemoryResult {
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
}

/** 自动记忆的内聚单元：暴露记忆卡片追加动作，并在内部驱动后台任务订阅与抽取扫描。 */
export function useChatAutoMemory({
  state,
  isDiskSessionHydrated,
  updateSession,
}: UseChatAutoMemoryParams): UseChatAutoMemoryResult {
  // 同步对象：已尝试过的抽取窗口 key，避免对同一窗口重复发起后台任务。
  const autoMemoryAttemptedKeysRef = useRef(new Set<string>())
  // 首次水合时只记录既有窗口而不触发，避免回放历史会话时误抽取。
  const autoMemoryHydratedRef = useRef(false)

  const appendMemorySaveCard = useMemoizedFn((event: MemoryBackgroundJobFinishedEvent): void => {
    const block = buildMemorySaveCardBlock(event)
    if (!block) return

    updateSession(event.input.sessionId, (session) => {
      let didAppend = false
      const messages = session.messages.map((message) => {
        if (message.id !== event.input.assistantMessageId || message.role !== 'assistant')
          return message

        const hasSameCard = message.blocks.some(
          (item) =>
            item.type === 'memory-save-card' &&
            (item.jobId === event.jobId || item.memory.id === block.memory.id)
        )
        if (hasSameCard) return message

        didAppend = true
        return {
          ...message,
          blocks: [...message.blocks, block],
        }
      })

      return didAppend
        ? {
            ...session,
            updatedAt: Date.now(),
            messages,
          }
        : session
    })
  })

  useMemoryBackgroundJobSubscription(appendMemorySaveCard)

  useEffect(() => {
    if (!isDiskSessionHydrated) return

    if (!autoMemoryHydratedRef.current) {
      for (const session of state.sessions) {
        const plan = buildAutoMemoryRequestPlan(session)
        if (plan) {
          autoMemoryAttemptedKeysRef.current.add(plan.key)
        }
      }
      autoMemoryHydratedRef.current = true
      return
    }

    for (const session of state.sessions) {
      const plan = buildAutoMemoryRequestPlan(session)
      if (!plan || autoMemoryAttemptedKeysRef.current.has(plan.key)) {
        continue
      }

      autoMemoryAttemptedKeysRef.current.add(plan.key)
      void rendererIpc.chat.createMemoryFromChatQaBackground(plan.input).catch((error) => {
        log.warn('自动记忆后台任务创建失败', { error })
      })
    }
  }, [isDiskSessionHydrated, state.sessions])

  return { appendMemorySaveCard }
}

/** 订阅后台记忆任务完成事件，懒加载注册表后把事件转交给卡片追加回调。 */
function useMemoryBackgroundJobSubscription(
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
