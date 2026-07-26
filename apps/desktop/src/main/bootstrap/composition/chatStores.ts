import {
  ChatContextRetrievalService,
  type ContextAttentionSessionRegistry,
} from '@velaros-ai/agent-runtime'

import { SessionSearchService } from '../../chat/SessionSearchService'
import { ActiveContextStore } from '../../storage/chat/ActiveContextStore'
import { ChatContextRetrievalIndexFileStore } from '../../storage/chat/ContextRetrievalIndexStore'
import { ChatPayloadStore } from '../../storage/chat/PayloadStore'
import { createRetrievalStateStoreAdapter } from '../../storage/chat/RetrievalStateStoreAdapter'
import { ChatStateStore } from '../../storage/chat/StateStore'

/**
 * 聊天持久化与检索层：会话 payload / state / active-context 存储与其上的检索、搜索服务。
 *
 * 先于执行 runtime 构造（`createExecutionRuntime` 直接消费这些存储与检索服务），聊天门面服务
 * 在执行 runtime 就绪后才装配。
 */
export function assembleChatStores(deps: {
  contextAttentionSessions: ContextAttentionSessionRegistry
}) {
  const { contextAttentionSessions } = deps
  const activeContextStore = new ActiveContextStore()
  const chatPayloadStore = new ChatPayloadStore()
  const chatStateStore = new ChatStateStore()
  const contextRetrievalService = new ChatContextRetrievalService(
    chatPayloadStore,
    createRetrievalStateStoreAdapter(chatStateStore),
    contextAttentionSessions,
    new ChatContextRetrievalIndexFileStore()
  )
  const sessionSearchService = new SessionSearchService(chatStateStore)
  return {
    activeContextStore,
    chatPayloadStore,
    chatStateStore,
    contextRetrievalService,
    sessionSearchService,
  }
}
