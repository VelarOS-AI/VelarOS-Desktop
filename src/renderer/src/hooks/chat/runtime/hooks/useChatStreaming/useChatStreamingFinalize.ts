import type { AppLocale } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import { updateChatSession } from '@/hooks/chat/runtime/models/chatStore'
import { chatStreamingStore } from '@/hooks/chat/runtime/models/chatStreamingStore'
import { translateMessage } from '@/i18n/core/i18n.shared'

import {
  applyStreamEndToSession,
  applyStreamStateToSession,
} from '../../../state/stream/chatStreamRuntimeState'

import type { ChatStreamingSessionRegistry } from './types'

export interface ChatStreamingFinalizeApi {
  finalizePendingStop: (streamScopeId: string) => void
}

/**
 * 域：一条流的**终态收口**。
 *
 * 一次正常结束会到两个独立信号：`state:done`（带运行结果）与 `end`（流关闭）。先到的一方只在
 * pending 上登记，两者齐了才写终态、停流、清状态：只凭 `done` 收尾会在尾部事件还没应用时把会话
 * 置为已完成；只凭 `end` 收尾则丢掉运行结果（轮次统计、完成标记）。只有 `end`、没有 `done` 的流
 * （中止、出错之后）按流关闭收尾。
 */
export function useChatStreamingFinalize({
  registry,
  locale,
}: {
  registry: ChatStreamingSessionRegistry
  locale: AppLocale
}): ChatStreamingFinalizeApi {
  const { markSessionStreaming, clearPendingStreamState } = registry

  const finalizePendingStop = useMemoizedFn((streamScopeId: string): void => {
    const pending = chatStreamingStore.streamSessions.get(streamScopeId)
    if (!pending) return

    const donePayload = pending.pendingDonePayload
    if (donePayload) {
      if (!pending.pendingStreamEnd) return

      pending.pendingDonePayload = null
      pending.pendingStreamEnd = false

      let shouldStopStreaming = false
      updateChatSession(streamScopeId, (session) => {
        const result = applyStreamStateToSession(session, donePayload)
        shouldStopStreaming = !!result.shouldStopStreaming
        return result.session
      })

      if (shouldStopStreaming) {
        markSessionStreaming(streamScopeId, false)
        clearPendingStreamState(streamScopeId)
      }
      return
    }

    if (pending.pendingStreamEnd) {
      pending.pendingStreamEnd = false
      updateChatSession(streamScopeId, (session) =>
        applyStreamEndToSession(session, translateMessage(locale, 'chat.streamEndedWithoutResult'))
      )
      markSessionStreaming(streamScopeId, false)
      clearPendingStreamState(streamScopeId)
    }
  })

  return { finalizePendingStop }
}
