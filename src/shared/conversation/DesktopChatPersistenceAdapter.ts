import type {
  ChatPersistedMessageEnvelope,
  ChatPersistedMessagePaging,
  ChatSessionStateTimelineSnapshot,
} from '@velaros/ipc'
import { isChatMessageConversationKind } from '@velaros/ipc/protocol'

import { isRecord, isUndefined } from '@velaros-ai/velaros/core'

import type { ProductConversationMessage } from './ProductConversation'
import { isProductConversationContentBlock } from './ProductConversation'

function isProductConversationMessageEnvelope(
  message: ChatPersistedMessageEnvelope
): message is ProductConversationMessage {
  return (
    isRecord(message) &&
    ((message.role === 'user' &&
      isChatMessageConversationKind(message.conversationKind) &&
      message.conversationKind !== 'assistant-output') ||
      (message.role === 'assistant' &&
        (isUndefined(message.conversationKind) ||
          message.conversationKind === 'assistant-output'))) &&
    message.blocks.every(isProductConversationContentBlock)
  )
}

/**
 * Desktop 写入产品中立时间线的组合适配器。
 *
 * 消息对象和块数组不做投影，确保 Desktop 产品块连同所有附加字段完整进入持久化层。
 */
export function createDesktopChatTimelineSnapshot(
  key: string,
  messages: ProductConversationMessage[],
  messagePaging: LooseOptional<ChatPersistedMessagePaging>
): ChatSessionStateTimelineSnapshot {
  return {
    key,
    messages,
    messagePaging,
  }
}

/**
 * 将持久化信封还原为 Desktop 产品消息。
 *
 * IPC 验证稳定外框；Desktop 校验当前角色、消息语义和块类型，不从旧字段推断分类。
 */
export function restoreDesktopConversationMessages(
  messages: readonly ChatPersistedMessageEnvelope[]
): ProductConversationMessage[] {
  return messages.map((message) => {
    if (!isProductConversationMessageEnvelope(message)) {
      throw new TypeError(
        `Unsupported persisted Desktop conversation message envelope: ${message.id}`
      )
    }
    return message
  })
}
