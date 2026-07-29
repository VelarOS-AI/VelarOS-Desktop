import type { ChatStreamConsumer } from '@velaros-ai/agent-runtime/chat-stream'
import { chatStreamProtocol } from '@velaros-ai/agent-runtime/chat-stream'
import { isArray, isObject, isString } from '@velaros-ai/core'
import type {
  ChatPromptFeatureId,
  ChatStreamEvent,
  ChatStreamSnapshot,
  StreamTurnContextPayload,
} from '@velaros-ai/core/types'

import {
  DesktopPluginPromptFeatures,
  DesktopRuntimeClosablePromptFeatures,
} from '@/runtime/conversation/desktopPromptFeaturePolicy'

const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>(DesktopPluginPromptFeatures)
const RuntimeDisablePromptFeatureIds = new Set<ChatPromptFeatureId>(
  DesktopRuntimeClosablePromptFeatures
)

export function readEnabledPromptFeatures(result: unknown): ChatPromptFeatureId[] {
  if (!result || !isObject(result)) return []

  const features = (result as Record<string, unknown>).enabledPromptFeatures
  if (!isArray(features)) return []

  return [...new Set(features)].filter(
    (feature): feature is ChatPromptFeatureId =>
      isString(feature) && PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

export function readDisabledPromptFeatures(result: unknown): ChatPromptFeatureId[] {
  if (!result || !isObject(result)) return []

  const features = (result as Record<string, unknown>).disabledPromptFeatures
  if (!isArray(features)) return []

  return [...new Set(features)].filter(
    (feature): feature is ChatPromptFeatureId =>
      isString(feature) && RuntimeDisablePromptFeatureIds.has(feature as ChatPromptFeatureId)
  )
}

export function shouldSyncRuntimeModelToSession(
  _runtimeModel: StreamTurnContextPayload['roleRuntimeModel']
): boolean {
  return false
}

export function hasHtmlArtifactProtocolPrompt(
  payload: StreamTurnContextPayload
): boolean {
  return payload.promptSegments.some((segment) => segment.id === 'runtime.html-artifact-protocol')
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
