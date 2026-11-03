import { IpcChannel } from '@velaros/ipc'

import { isArray, isRecord, isString } from '@velaros-ai/velaros/core'
import type { AgentModelResolverApi } from '@velaros-ai/velaros/model'

import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'

import { typedIpc } from '../../adapters/ipc/IpcTransport'
import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { AssistanceService } from '../../application/services/AssistanceService'
import { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { HistoryService } from '../../application/services/HistoryService'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import { RuntimeInspectionService } from '../../application/services/RuntimeInspectionService'
import { SessionInspectionService } from '../../application/services/SessionInspectionService'
import type { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import type { ChatPayloadStore } from '../../application/state/ChatPayloadStore'
import type { ChatStateStore } from '../../application/state/ChatStateStore'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'

import { productAnalyticsMetrics } from './RendererIntegration'
import { streamRecoveryStore } from './SharedResources'

/** 聊天门面装配：会话检视、辅助任务、历史与 ChatService。 */
export function assembleChat(deps: {
  memory: MemoryServiceApi
  conversationRuntime: ConversationRuntimeApi
  modelResolver: AgentModelResolverApi
  configService: ConfigServiceApi
  selectModel: ExecutionChatConfigResolver
  velarHookRuntime: VelarHookRuntimeApi
  chatPayloadStore: ChatPayloadStore
  chatFolderRegistryStore: ChatFolderRegistryStore
  chatStateStore: ChatStateStore
}) {
  const { configService, velarHookRuntime, chatPayloadStore, chatStateStore } = deps

  const sessionInspection = new SessionInspectionService({
    loadSession: (sessionId) => chatStateStore.loadSession(sessionId),
    loadAllSessions: () => chatStateStore.loadAllSessions(),
    loadFolderRegistry: () => deps.chatFolderRegistryStore.load(),
    analytics: productAnalyticsMetrics,
    recordHistoryEvent: (event) => velarHookRuntime.recordEvent(event),
  })

  const runtimeInspection = new RuntimeInspectionService({
    sessions: sessionInspection,
    execution: deps.conversationRuntime,
    activity: (sessionId) => velarHookRuntime.sessionExecutionActivity(sessionId),
  })
  const assistanceService = new AssistanceService({
    config: configService,
    selectModel: deps.selectModel,
    modelResolver: deps.modelResolver,
    assertAccess: () => sessionAccess.assertAuthenticated(),
  })
  const chatService = new ChatService({
    folderRegistryStore: deps.chatFolderRegistryStore,
    conversationRuntime: deps.conversationRuntime,
    recordHookEvent: (event) => velarHookRuntime.recordEvent(event),
    streamRecovery: streamRecoveryStore,
    sendStreamEvent: (window, envelope) =>
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_StreamEvent, envelope),
  })
  const historyService = new HistoryService({
    state: chatStateStore,
    payloads: chatPayloadStore,
    folders: deps.chatFolderRegistryStore,
    recovery: streamRecoveryStore,
    stopSession: (sessionId) => deps.conversationRuntime.deleteSession(sessionId),
    observers: [
      sessionInspection,
      {
        name: 'memory-task-settlement',
        saved: (sessionId, snapshot) => {
          const markers = snapshot.session.messageRunMarkers
          const ids = (isArray(markers) ? markers : []).flatMap((marker) =>
            isRecord(marker) && marker.status === 'completed' && isString(marker.messageId)
              ? [marker.messageId]
              : []
          )
          return deps.memory.capture.acknowledgeTask(sessionId, ids)
        },
      },
    ],
  })
  return {
    sessionInspection,
    runtimeInspection,
    assistanceService,
    historyService,
    chatService,
  }
}
