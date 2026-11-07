import type {
  ChatPersistedMessageEnvelope,
  ChatPersistedMessagePaging,
  ChatSessionStateTimelineSnapshot,
} from '@velaros/ipc'

import type { ProductConversationMessage } from './ProductConversation'
import { isProductConversationContentBlock } from './ProductConversation'

function isProductConversationMessageEnvelope(
  message: ChatPersistedMessageEnvelope
): message is ProductConversationMessage {
  return (
    (message.role === 'user' || message.role === 'assistant') &&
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
 * IPC 验证稳定外框；Desktop 只接受当前产品块和消息角色，块内容保持原对象。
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
