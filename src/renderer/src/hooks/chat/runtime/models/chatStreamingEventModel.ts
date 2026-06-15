import type { ChatStreamConsumer } from '@velaros/core/chat-stream'
import { chatStreamProtocol } from '@velaros/core/chat-stream'
import { AirJellyAutoModelId } from '@velaros/core/constants/modelCatalog'
import { PluginPromptFeatures } from '@velaros/core/constants/promptFeatures'
import type {
  ChatPromptFeatureId,
  ChatStreamEvent,
  ChatStreamSnapshot,
  StreamTurnContextPayload,
} from '@velaros/core/types'

const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>(PluginPromptFeatures)

export function readEnabledPromptFeatures(result: unknown): ChatPromptFeatureId[] {
  if (!result || !isObject(result)) return []

  const features = (result as Record<string, unknown>).enabledPromptFeatures
  if (!isArray(features)) return []

  return [...new Set(features)].filter(
    (feature): feature is ChatPromptFeatureId =>
      isString(feature) && PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

export function shouldSyncRuntimeModelToSession(
  runtimeModel: StreamTurnContextPayload['roleRuntimeModel']
): boolean {
  return (
    !!runtimeModel &&
    runtimeModel.resolutionSource === 'chat-config' &&
    runtimeModel.provider === 'airjelly' &&
    !runtimeModel.model.isBlank &&
    runtimeModel.model !== AirJellyAutoModelId
  )
}

export function isTerminalStreamEvent(event: ChatStreamEvent): boolean {
  return chatStreamProtocol.isTerminalEvent(event)
}

export function shouldRecoverStoppedSessionForStreamEvent(event: ChatStreamEvent): boolean {
  return !chatStreamProtocol.isTerminalEvent(event)
}

export function shouldDropLateStreamInput(
  consumer: Pick<ChatStreamConsumer, 'wasUserAborted'>
): boolean {
  return consumer.wasUserAborted
}

export function shouldRecoverStreamingAfterDisconnect(
  consumer: Pick<ChatStreamConsumer, 'mayRecoverFromDisconnect'>
): boolean {
  return consumer.mayRecoverFromDisconnect
}

export function shouldRecoverStreamSnapshot(
  snapshot: Pick<ChatStreamSnapshot, 'isStreaming' | 'items'>,
  wasUserAborted: boolean
): boolean {
  if (!snapshot.isStreaming || wasUserAborted) return false

  return !snapshot.items.some(
    (item) => item.kind === 'event' && chatStreamProtocol.isTerminalEvent(item.event)
  )
}
