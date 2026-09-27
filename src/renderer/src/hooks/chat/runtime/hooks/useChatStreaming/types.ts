import type { AppLocale } from '@velaros/ipc/protocol'

import type { PendingStreamSessionState } from '@/hooks/chat/runtime/models/chatStreamingStore'

export interface UseChatStreamingOptions {
  locale: AppLocale
}

// 命名约定：`streamScopeId` = 流式寻址用的 scope key；member=session 下它**恒等于**
// `sessionId`（裸 source session id），内核侧的 ChatStreamScope 恒等转发层已删。下面凡按
// 流式 scope 寻址的方法一律用 streamScopeId，避免把两者混用——这正是历史上反复回归的根源。
export interface UseChatStreamingReturn {
  streamingRef: { current: boolean }
  prepareSessionStreamStart: (sessionId: string) => void
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
  discardSessionStreamState: (streamScopeId: string) => void
  flushSessionCache: (sessionId: string) => void
  markSessionStreaming: (streamScopeId: string, streaming: boolean) => void
  isSessionStreaming: (streamScopeId: string) => boolean
  /** 退出前把起搏器里还没应用的事件落进会话，随后同步落盘。 */
  flushAllPendingEvents: () => void
}

export interface ChatStreamingSessionRegistry {
  getActiveSessionId: () => string
  isSessionActive: (sessionId: string) => boolean
  getPendingStreamState: (streamScopeId: string) => PendingStreamSessionState
  isSessionStreaming: (streamScopeId: string) => boolean
  isSessionAwaitingInteraction: (streamScopeId: string) => boolean
  markSessionStreaming: (streamScopeId: string, streaming: boolean) => void
  markSessionRecoveredStreaming: (streamScopeId: string) => void
  acceptStreamSequence: (streamScopeId: string, sequence?: number) => boolean
  clearPendingStreamState: (streamScopeId: string) => void
  streamingRef: { current: boolean }
}
