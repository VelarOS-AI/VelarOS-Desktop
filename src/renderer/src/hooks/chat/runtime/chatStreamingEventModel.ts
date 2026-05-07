import { AirJellyAutoModelId } from '@shared/constants/modelCatalog'
import type {
  ChatPromptFeatureId,
  ChatStreamEvent,
  StreamTurnContextPayload,
} from '@shared/types'

const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
])

export function readEnabledPromptFeatures(result: unknown): ChatPromptFeatureId[] {
  if (!result || typeof result !== 'object' || !('enabledPromptFeatures' in result)) {
    return []
  }

  const features = Reflect.get(result, 'enabledPromptFeatures')
  if (!Array.isArray(features)) {
    return []
  }

  return [...new Set(features)].filter(
    (feature): feature is ChatPromptFeatureId =>
      typeof feature === 'string' && PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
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
