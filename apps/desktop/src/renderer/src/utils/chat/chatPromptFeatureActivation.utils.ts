import type { ChatPromptFeatureId } from '@velaros-ai/agent/protocol'

export const ActivateChatPromptFeatureEventName = 'velaros:activate-chat-prompt-feature'

interface ActivateChatPromptFeatureEventDetail {
  feature?: unknown
  handled?: boolean
}

/** 请求当前可见输入框开启一项会话能力，返回是否已被消费。 */
export function requestActivateChatPromptFeature(feature: ChatPromptFeatureId): boolean {
  const detail: ActivateChatPromptFeatureEventDetail = { feature, handled: false }
  window.dispatchEvent(new CustomEvent(ActivateChatPromptFeatureEventName, { detail }))
  return !!detail.handled
}

