import { isRecord, isString } from '@velaros-ai/core'

import type {
  ChatPersistedMessageEnvelope,
  ChatPersistedMessagePaging,
  ChatSessionStateTimelineSnapshot,
} from '@velaros/ipc'

import type {
  ProductConversationContentBlock,
  ProductConversationMessage,
} from './ProductConversation'

const ProductConversationBlockTypes = new Set([
  'text',
  'thinking',
  'tool-call',
  'html-artifact',
  'assistant-generated-file',
  'assistant-source',
  'capability-auto-approval',
  'user-action-card',
  'system-tool-install-suggestion',
  'scheduled-task-proposal',
  'flagged-task',
  'project-auto-approval',
])

function isProductConversationContentBlock(
  value: unknown
): value is ProductConversationContentBlock {
  return isRecord(value) && isString(value.type) && ProductConversationBlockTypes.has(value.type)
}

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
  messagePaging: LooseOptional<ChatPersistedMessagePaging>,
  truncateToTotalCount?: LooseOptional<number>
): ChatSessionStateTimelineSnapshot {
  return {
    key,
    messages,
    messagePaging,
    truncateToTotalCount,
  }
}

/**
 * 将持久化信封还原为 Desktop 产品消息。
 *
 * IPC 已验证稳定外框；Desktop 只收窄自身允许的消息角色。块内容继续保持原对象，
 * 后续由产品会话投影器按块判别字段解释，不会在持久化边界丢弃未知或产品块。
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
