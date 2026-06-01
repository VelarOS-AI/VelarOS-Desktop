import { AirJellyAutoModelId } from '@shared/constants/modelCatalog'
import { PluginPromptFeatures } from '@shared/constants/promptFeatures'
import type { ChatPromptFeatureId, ChatStreamEvent, StreamTurnContextPayload } from '@shared/types'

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
  return (
    event.type === 'end' ||
    event.type === 'error' ||
    (event.type === 'state' &&
      (event.payload.kind === 'done' ||
        event.payload.kind === 'aborted' ||
        event.payload.kind === 'error'))
  )
}

export function shouldRecoverStoppedSessionForStreamEvent(event: ChatStreamEvent): boolean {
  return !isTerminalStreamEvent(event)
}
