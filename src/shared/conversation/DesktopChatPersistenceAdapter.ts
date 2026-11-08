import type { ChatPersistedMessagePaging, ChatSessionStateTimelineSnapshot } from '@velaros/ipc'
import { isChatPersistedMessageEnvelope } from '@velaros/ipc'
import { isChatMessageConversationKind, isContentBlock } from '@velaros/ipc/protocol'

import { isArray, isRecord, isUndefined } from '@velaros-ai/velaros/core'

import type { ProductConversationMessage } from './ProductConversation'

function isProductConversationMessageEnvelope(
  message: unknown
): message is ProductConversationMessage {
  return (
    isChatPersistedMessageEnvelope(message) &&
    isRecord(message) &&
    ((message.role === 'user' &&
      isChatMessageConversationKind(message.conversationKind) &&
      message.conversationKind !== 'assistant-output') ||
      (message.role === 'assistant' &&
        (isUndefined(message.conversationKind) ||
          message.conversationKind === 'assistant-output'))) &&
    message.blocks.every(isContentBlock)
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
 * IPC 验证稳定外框；Desktop 在恢复边界核验当前角色、消息语义和块字段，不从旧字段推断分类。
 */
export function restoreDesktopConversationMessages(
  messages: unknown
): ProductConversationMessage[] {
  if (!isArray(messages)) throw new TypeError('Unsupported persisted Desktop conversation messages')
  return messages.map((message, index) => {
    if (!isProductConversationMessageEnvelope(message)) {
      throw new TypeError(`Unsupported persisted Desktop conversation message envelope at ${index}`)
    }
    return message
  })
}
