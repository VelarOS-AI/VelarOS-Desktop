import type { RetrievalStateStorePort } from '@velaros-ai/agent-runtime'
import { isRecord, isString } from '@velaros-ai/core'
import type { ChatMessage, ContentBlock } from '@velaros-ai/core/types'

import type { ChatPersistedMessageEnvelope } from '@velaros/ipc'

import type { ChatStateStore } from './StateStore'

const KernelRetrievalBlockTypes = new Set([
  'text',
  'thinking',
  'tool-call',
  'html-artifact',
  'assistant-generated-file',
  'assistant-source',
  'capability-auto-approval',
  'user-action-card',
])

function isKernelRetrievalContentBlock(value: unknown): value is ContentBlock {
  return isRecord(value) && isString(value.type) && KernelRetrievalBlockTypes.has(value.type)
}

/**
 * 产品中立持久化消息到 Kernel 检索读模型的 Desktop 适配器。
 *
 * 产品块始终完整保留在存储中；检索端口只读取 Kernel 已声明可索引的通用块，
 * 因为该端口的职责只是建立文本和工具调用索引，不是重组产品会话。
 */
export function projectPersistedMessageForKernelRetrieval(
  message: ChatPersistedMessageEnvelope
): ChatMessage {
  if (message.role !== 'user' && message.role !== 'assistant') {
    throw new TypeError(`Unsupported persisted retrieval message role: ${message.role}`)
  }

  return {
    id: message.id,
    role: message.role,
    blocks: message.blocks.filter(isKernelRetrievalContentBlock),
    timestamp: message.timestamp,
  }
}

export function createRetrievalStateStoreAdapter(
  stateStore: ChatStateStore
): RetrievalStateStorePort {
  return {
    loadSessionMessages: async (sessionId) =>
      (await stateStore.loadSessionMessages(sessionId)).map(
        projectPersistedMessageForKernelRetrieval
      ),
    loadSessionMessage: async (sessionId, index) => {
      const message = await stateStore.loadSessionMessage(sessionId, index)
      return message ? projectPersistedMessageForKernelRetrieval(message) : null
    },
    loadSessionContextSnapshot: (sessionId) => stateStore.loadSessionContextSnapshot(sessionId),
  }
}
