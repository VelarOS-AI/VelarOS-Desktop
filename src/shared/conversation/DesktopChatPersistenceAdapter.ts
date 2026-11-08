import type { ChatPersistedMessageEnvelope, ChatPersistedWorkerThread } from '@velaros/ipc'
import { isChatPersistedMessageEnvelope } from '@velaros/ipc'
import {
  isChatMessageConversationKind,
  isContentBlock,
  isSerializedMessage,
  type SerializedMessage,
} from '@velaros/ipc/protocol'

import { isArray, isPlainObject, isRecord, isString, isUndefined } from '@velaros-ai/velaros/core'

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

/** 主时间线与 worker 共用一份 exact-ID 载荷表，消息块及产品扩展原样保留。 */
export function packDesktopConversationMessages(
  messages: ProductConversationMessage[],
  workerThreads: ReadonlyArray<{ threadId: string; messages: ProductConversationMessage[] }>
): {
  messages: ChatPersistedMessageEnvelope[]
  workerThreads: ChatPersistedWorkerThread[]
  payloads: Record<string, string>
} {
  const identities = new Map<string, Nullable<string>>()
  const payloads = new Map<string, string>()
  const pack = (message: ProductConversationMessage): ChatPersistedMessageEnvelope => {
    if (!isProductConversationMessageEnvelope(message))
      throw new TypeError('Unsupported Desktop conversation message')
    const { serialized, ...envelope } = message
    if (!isUndefined(serialized) && !isSerializedMessage(serialized))
      throw new TypeError('Unsupported Desktop conversation payload')
    const bytes = isUndefined(serialized) ? null : JSON.stringify(serialized)
    if (identities.has(message.id) && identities.get(message.id) !== bytes)
      throw new TypeError(`Conflicting Desktop conversation payload for ${message.id}`)
    identities.set(message.id, bytes)
    if (bytes !== null) payloads.set(message.id, bytes)
    return envelope
  }
  return {
    messages: messages.map(pack),
    workerThreads: workerThreads.map((thread) => ({
      ...thread,
      messages: thread.messages.map(pack),
    })),
    payloads: Object.fromEntries(payloads),
  }
}

/**
 * 同一响应中的所有消息组一次解码、一次校验；不能为每个 worker 单独消费同一张载荷表。
 * Main 已验证私有引用完整性，产品边界只解释本次必填 payload map。
 */
export function restoreDesktopConversationMessageGroups(
  groups: readonly unknown[],
  payloads: Record<string, string>
): ProductConversationMessage[][] {
  if (!isPlainObject(payloads))
    throw new TypeError('Unsupported persisted Desktop conversation payloads')
  const decoded = new Map<string, SerializedMessage>()
  for (const [id, bytes] of Object.entries(payloads)) {
    if (!isString(bytes))
      throw new TypeError(`Unsupported persisted Desktop conversation payload for ${id}`)
    const value: unknown = JSON.parse(bytes)
    if (!isSerializedMessage(value))
      throw new TypeError(`Unsupported persisted Desktop conversation payload for ${id}`)
    decoded.set(id, value)
  }
  const consumed = new Set<string>()
  const restored = groups.map((messages) => {
    if (!isArray(messages))
      throw new TypeError('Unsupported persisted Desktop conversation messages')
    return messages.map((message, index) => {
      if (!isChatPersistedMessageEnvelope(message) || Object.hasOwn(message, 'serialized'))
        throw new TypeError(
          `Unsupported persisted Desktop conversation message envelope at ${index}`
        )
      const serialized = Object.hasOwn(payloads, message.id) ? decoded.get(message.id) : undefined
      const restoredMessage = serialized ? { ...message, serialized } : message
      if (!isProductConversationMessageEnvelope(restoredMessage))
        throw new TypeError(
          `Unsupported persisted Desktop conversation message envelope at ${index}`
        )
      if (serialized) consumed.add(message.id)
      return restoredMessage
    })
  })
  if (consumed.size !== decoded.size)
    throw new TypeError('Unmatched persisted Desktop conversation payload')
  return restored
}
