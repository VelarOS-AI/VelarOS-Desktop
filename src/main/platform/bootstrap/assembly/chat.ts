import { EngineChatService } from '@agent-engines/main/chat/EngineChatService'
import { extractEngineUserPrompt } from '@agent-engines/main/chat/EnginePrompt'
import { SessionExecutionRouter } from '../../application/runtime/SessionExecutionRouter'
import { AssistanceService } from '../../application/services/AssistanceService'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { HistoryService } from '../../application/services/HistoryService'
import { SessionInspectionService } from '../../application/services/SessionInspectionService'
import { RuntimeInspectionService } from '../../application/services/RuntimeInspectionService'
import { streamRecoveryStore } from './SharedResources'
import { productAnalyticsMetrics } from './RendererIntegration'
import type { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import { EngineExecutionCoordinator } from '@agent-engines/main/chat/EngineExecutionCoordinator'
import { withEngineHookEvents } from '@agent-engines/main/chat/EngineHookEventBridge'
import { getEngineSessionLedger, getEngineSessionService } from '@agent-engines/main/runtime'

import { IpcChannel } from '@velaros/ipc'

import type { ConversationRuntimeApi } from '../../application/runtime/ConversationRuntime'
import type { AgentModelResolverApi } from '@velaros-ai/model'
import { ChatService } from '../../application/services/ChatService'
import { ChatStreamBridge } from '../../adapters/ipc/ChatStreamBridge'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { VelarHookRuntimeApi } from '@main/platform/adapters/hooks/VelarHookRuntime'
import { typedIpc } from '../../adapters/ipc'
import type { ChatPayloadStore } from '../../application/state/ChatPayloadStore'
import type { ChatStateStore } from '../../application/state/ChatStateStore'

/** 聊天门面装配：执行协调器 + ChatService。 */
export function assembleChat(deps: {
  conversationRuntime: ConversationRuntimeApi
  modelResolver: AgentModelResolverApi
  configService: ConfigServiceApi
  isEngineRuntimeEnabled: () => boolean
  velarHookRuntime: VelarHookRuntimeApi
  chatPayloadStore: ChatPayloadStore
  chatFolderRegistryStore: ChatFolderRegistryStore
  chatStateStore: ChatStateStore
}) {
  const { configService, isEngineRuntimeEnabled, velarHookRuntime, chatPayloadStore, chatStateStore } =
    deps

  const sessionInspection = new SessionInspectionService({
    loadAllSessions: () => chatStateStore.loadAllSessions(),
    loadFolderRegistry: () => deps.chatFolderRegistryStore.load(),
    analytics: productAnalyticsMetrics,
    recordHistoryEvent: (event) => velarHookRuntime.recordEvent(event),
  })

  // 进程级唯一 owner：装配根显式登记 ledger/service，所有 surface 共享同一 driver 注册表与互斥。
  const engineSessionLedger = getEngineSessionLedger()
  const engineSessionService = getEngineSessionService()
  const engineExecutionCoordinator = new EngineExecutionCoordinator(
    engineSessionService,
    isEngineRuntimeEnabled,
    // 引擎流桥外面套一层 hook 事件记账：不套的话 events/stream/follow 对引擎会话整体失明
    //（流只经引擎协调器，从不路过 Solo 协调器那条唯一的记账点）。
    (window, sourceSessionId, onRecoveryFailure) =>
      withEngineHookEvents(
        new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure, recovery: streamRecoveryStore }),
        sourceSessionId,
        velarHookRuntime
      )
  )
  const engineChatService = new EngineChatService({
    coordinator: engineExecutionCoordinator,
    bindings: deps.chatFolderRegistryStore,
    isEnabled: isEngineRuntimeEnabled,
    assertAccess: () => sessionAccess.assertAuthenticated(),
    preparePrompt: async (payload, _binding, signal) => extractEngineUserPrompt(payload, signal),
  })
  const execution = new SessionExecutionRouter({
    conversation: deps.conversationRuntime,
    bindings: deps.chatFolderRegistryStore,
    engine: (sessionId, binding) => engineChatService.resolve(sessionId, binding),
  })
  const runtimeInspection = new RuntimeInspectionService({
    sessions: sessionInspection,
    execution,
    activity: (sessionId) => velarHookRuntime.sessionExecutionActivity(sessionId),
  })
  const assistanceService = new AssistanceService({
    config: configService,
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
    execution,
  })
  const historyService = new HistoryService({
    state: chatStateStore,
    payloads: chatPayloadStore,
    folders: deps.chatFolderRegistryStore,
    recovery: streamRecoveryStore,
    stopSession: (sessionId) => deps.conversationRuntime.deleteSession(sessionId),
    observers: [sessionInspection],
  })
  return {
    execution,
    sessionInspection,
    runtimeInspection,
    engineChatService,
    assistanceService,
    historyService,
    chatService,
    engineSessionLedger,
    engineSessionService,
  }
}
