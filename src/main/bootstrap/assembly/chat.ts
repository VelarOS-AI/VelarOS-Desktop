import { IpcChannel } from '@velaros/ipc'

import type { AgentModelResolverApi } from '@velaros-ai/velaros/model'

import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'

import { typedIpc } from '../../adapters/ipc/IpcTransport'
import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { AssistanceService } from '../../application/services/AssistanceService'
import { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { HistoryService } from '../../application/services/HistoryService'
import type { PeopleServiceApi } from '../../application/services/PeopleService'
import { RuntimeInspectionService } from '../../application/services/RuntimeInspectionService'
import { SessionInspectionService } from '../../application/services/SessionInspectionService'
import type { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import type { ChatStateStore } from '../../application/state/ChatStateStore'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'

import { productAnalyticsMetrics } from './RendererIntegration'
import { streamRecoveryStore } from './SharedResources'

/** 聊天门面装配：会话检视、辅助任务、历史与 ChatService。 */
export function assembleChat(deps: {
  conversationRuntime: ConversationRuntimeApi
  modelResolver: AgentModelResolverApi
  configService: ConfigServiceApi
  selectModel: ExecutionChatConfigResolver
  velarHookRuntime: VelarHookRuntimeApi
  chatFolderRegistryStore: ChatFolderRegistryStore
  chatStateStore: ChatStateStore
  people: Pick<PeopleServiceApi, 'get'>
}) {
  const { configService, velarHookRuntime, chatStateStore } = deps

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
    nextSuggestions: (sessionId, inputId, language) =>
      deps.conversationRuntime.nextSuggestions(sessionId, inputId, language),
    config: configService,
    selectModel: deps.selectModel,
    modelResolver: deps.modelResolver,
    people: deps.people,
    assertAccess: () => sessionAccess.assertAuthenticated(),
  })
  const chatService = new ChatService({
    assertSessionWritable: (id) => chatStateStore.assertSessionWritable(id),
    conversationRuntime: deps.conversationRuntime,
    recordHookEvent: (event) => velarHookRuntime.recordEvent(event),
    streamRecovery: streamRecoveryStore,
    sendStreamEvent: (window, envelope) =>
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_StreamEvent, envelope),
  })
  const historyService = new HistoryService({
    state: chatStateStore,
    folders: deps.chatFolderRegistryStore,
    recovery: streamRecoveryStore,
    stopSession: (sessionId) => deps.conversationRuntime.deleteSession(sessionId),
    observers: [sessionInspection],
  })
  return {
    sessionInspection,
    runtimeInspection,
    assistanceService,
    historyService,
    chatService,
  }
}
