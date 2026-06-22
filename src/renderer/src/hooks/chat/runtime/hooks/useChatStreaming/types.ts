import type {
  AppLocale,
  ChatPromptFeatureId,
  SerializedMessage,
  StreamTurnContextPayload,
} from '@velaros/core/types'

import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'

import type { WithWorkspaceMutationLock } from '../workspaceMutationLock'

export interface PrepareSessionStreamStartOptions {
  htmlArtifactProtocolEnabled?: boolean
  workspaceContextId?: LooseOptional<string>
}

export interface UseChatStreamingOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
  onRuntimeModelFallback?: (
    runtimeModel: StreamTurnContextPayload['roleRuntimeModel'],
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ) => void
  onPromptFeaturesEnabled?: (
    features: ChatPromptFeatureId[],
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ) => void
}

export interface UseChatStreamingReturn {
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
  interruptActiveStream: (summary: string) => void
  discardSessionStreamState: (sessionId: string) => void
  flushSessionCache: (sessionId: string) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  isSessionStreaming: (sessionId: string) => boolean
  setPendingClientRequest: (sessionId: string, request: Nullable<SerializedMessage[]>) => void
  flushAllPendingText: () => void
}

export interface ChatStreamingSessionRegistry {
  getActiveSessionId: () => string
  getSessionStreamWorkspaceContextId: (sessionId: string) => Nullable<string>
  getSessionTextTail: (sessionId: string) => string
  getPendingStreamState: (sessionId: string) => PendingStreamSessionState
  isSessionStreaming: (sessionId: string) => boolean
  isSessionAwaitingInteraction: (sessionId: string) => boolean
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  markSessionRecoveredStreaming: (sessionId: string) => void
  acceptStreamSequence: (sessionId: string, sequence?: number) => boolean
  cancelPendingTextFlush: (sessionId: string) => void
  clearPendingStreamState: (sessionId: string) => void
  getPendingClientRequest: (sessionId: string) => Nullable<SerializedMessage[]>
  setPendingClientRequest: (sessionId: string, request: Nullable<SerializedMessage[]>) => void
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
}
