import { AirJellyAutoModelId } from '@shared/constants/modelCatalog'
import { PluginPromptFeatures } from '@shared/constants/promptFeatures'
import { chatStreamProtocol } from '@shared/chat-stream'
import type {
  ChatPromptFeatureId,
  ChatStreamEvent,
  ChatStreamSnapshot,
  StreamTurnContextPayload,
} from '@shared/types'

const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>(PluginPromptFeatures)

export function readEnabledPromptFeatures(result: unknown): ChatPromptFeatureId[] {
  if (!result || !isObject(result)) {
    return []
  }

  const features = (result as Record<string, unknown>).enabledPromptFeatures
  if (!isArray(features)) {
    return []
  }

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
    (!!runtimeModel.fallbackReason ||
      (runtimeModel.provider === 'airjelly' &&
        !runtimeModel.model.isBlank &&
        runtimeModel.model !== AirJellyAutoModelId))
  )
}

export function isTerminalStreamEvent(event: ChatStreamEvent): boolean {
  return chatStreamProtocol.isTerminalEvent(event)
}

export function shouldReleaseLocalInterruptForStreamEvent(event: ChatStreamEvent): boolean {
  return chatStreamProtocol.isCloseMarkerEvent(event)
}

export function shouldRecoverStoppedSessionForStreamEvent(event: ChatStreamEvent): boolean {
  return !chatStreamProtocol.isTerminalEvent(event)
}

export function shouldRecoverStreamSnapshot(
  snapshot: Pick<ChatStreamSnapshot, 'isStreaming' | 'items'>,
  isLocallyInterrupted: boolean
): boolean {
  if (!snapshot.isStreaming || isLocallyInterrupted) {
    return false
  }

  return !snapshot.items.some(
    (item) => item.kind === 'event' && chatStreamProtocol.isTerminalEvent(item.event)
  )
}
