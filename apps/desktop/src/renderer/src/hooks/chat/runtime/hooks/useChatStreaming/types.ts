import type {
  AppLocale,
  ChatPromptFeatureId,
  SerializedMessage,
  StreamTurnContextPayload,
} from '@velaros-ai/core/types'

import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'

import type { WithWorkspaceMutationLock } from '../workspaceMutationLock'

export interface PrepareSessionStreamStartOptions {
  htmlArtifactProtocolEnabled?: boolean
}

export interface UseChatStreamingOptions {
  locale: AppLocale
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
  onRuntimeModelFallback?: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string,
  ) => void
  onPromptFeaturesEnabled?: (
    features: ChatPromptFeatureId[],
    sessionId: string,
  ) => void
  onPromptFeaturesDisabled?: (
    features: ChatPromptFeatureId[],
    sessionId: string,
  ) => void
}

// 命名约定：`streamScopeId` = session + workspaceContextId 的复合 scope key（见
// createChatStreamScopeKey）；`sessionId` = 裸 source session id。下面凡按流式 scope
// 寻址的方法一律用 streamScopeId，避免把两者混用——这正是历史上反复回归的根源。
export interface UseChatStreamingReturn {
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  discardSessionStreamState: (streamScopeId: string) => void
  flushSessionCache: (sessionId: string) => void
  markSessionStreaming: (streamScopeId: string, streaming: boolean) => void
  isSessionStreaming: (streamScopeId: string) => boolean
  setPendingClientRequest: (
    streamScopeId: string,
    request: Nullable<SerializedMessage[]>
  ) => void
  flushAllPendingText: () => void
}

export interface ChatStreamingSessionRegistry {
  getActiveSessionId: () => string
  isSessionActiveInAnySurface: (sessionId: string) => boolean
  getSessionStreamWorkspaceContextId: (streamScopeId: string) => Nullable<string>
  getSessionTextTail: (streamScopeId: string) => string
  getPendingStreamState: (streamScopeId: string) => PendingStreamSessionState
  isSessionStreaming: (streamScopeId: string) => boolean
  isSessionAwaitingInteraction: (streamScopeId: string) => boolean
  markSessionStreaming: (streamScopeId: string, streaming: boolean) => void
  markSessionRecoveredStreaming: (streamScopeId: string) => void
  acceptStreamSequence: (streamScopeId: string, sequence?: number) => boolean
  cancelPendingTextFlush: (streamScopeId: string) => void
  clearPendingStreamState: (streamScopeId: string) => void
  getPendingClientRequest: (streamScopeId: string) => Nullable<SerializedMessage[]>
  setPendingClientRequest: (
    streamScopeId: string,
    request: Nullable<SerializedMessage[]>
  ) => void
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
}
