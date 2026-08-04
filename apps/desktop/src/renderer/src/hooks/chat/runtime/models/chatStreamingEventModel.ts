import type { ChatStreamConsumer } from '@velaros-ai/agent/chat-stream'
import { chatStreamProtocol } from '@velaros-ai/agent/chat-stream'
import type {
  ChatPromptFeatureId,
  ChatStreamEvent,
  ChatStreamSnapshot,
  StreamTurnContextPayload,
} from '@velaros-ai/agent/protocol'
import { isArray, isObject, isString } from '@velaros-ai/core'

// 域：流事件的**纯判定**（要不要丢/要不要恢复/事件里带了什么开关），不碰 session 状态。
//
// 判定住这里而不是散在 listen/applicator 里：同一个问题（「这条事件现在该怎么处理」）在
// 前台/后台/快照恢复三条路径上必须给同一个答案；判定散开过一次，后台会话的终止事件与
// 前台走了两套口径，答案永不落盘（见 useChatStreamingListen 头注）。
//
// **白名单是安全边界**：`readEnabledPromptFeatures` / `readDisabledPromptFeatures` 只认
// 白名单内的 feature id——工具结果是模型可影响的输入，未过滤等于让模型自行开启任意提示特性。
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
