import { shellEnvironment, streamRecoveryStore } from './SharedResources'
import type { AgentModelResolverApi } from '@velaros-ai/model'
import { toOptional } from '@velaros-ai/core'
import { withEngineHookEvents } from '@agent-engines/main/chat/EngineHookEventBridge'
import { ChatStreamBridge } from '../../adapters/ipc/ChatStreamBridge'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { VelarHookRuntimeApi } from '@main/platform/adapters/hooks/VelarHookRuntime'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import { createConversationConfiguration } from '../../application/runtime/ConversationConfiguration'
import { createConversationRuntime } from '../../application/runtime/ConversationRuntime'
import { storagePathService } from './SharedResources'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import { createDesktopScriptRunner } from '../../infrastructure/process/ScriptRunner'
import workerPath from '../../infrastructure/process/script-worker.ts?modulePath'
import { compactToolResultForDisplay } from '@velaros-ai/agent'
import { mergeContentAddressedToolResults } from '../../domain/rules/HistoryPayloads'
import { isConversationTurnInputMessage } from '@velaros-ai/agent/protocol'
import { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import { ChatStateStore } from '../../application/state/ChatStateStore'
import { ChatPayloadStore } from '../../application/state/ChatPayloadStore'
import { SessionSearchService } from '../../application/services/SessionSearchService'
import { LedgerExecutionSpanScopeFactory } from '@velaros-ai/agent'
import { SessionDebugReader } from '../../application/services/SessionDebugReader'
import type { HistoryObserver } from '../../application/services/HistoryService'
/** 独立组装主聊天的模型配置、工作区和流交付。 */
export function assembleConversation(deps: {
  configService: ConfigServiceApi
  modelResolver: AgentModelResolverApi
  selectModel: ExecutionChatConfigResolver
  workspaceRootService: WorkspaceRootServiceApi
  velarHookRuntime: VelarHookRuntimeApi
}) {
  const configuration = createConversationConfiguration({
    read: () => ({ chat: deps.configService.chatConfig, system: deps.configService.systemConfig }),
    selectModel: deps.selectModel,
    modelResolver: deps.modelResolver,
  })
  return createConversationRuntime({
    runner: createDesktopScriptRunner({ workerPath }),
    environment: shellEnvironment,
    dataDir: storagePathService.getConversationRuntimeDir(),
    configure: (request, signal) => configuration.configure(request, signal),
    workspace: (sessionId) => toOptional(deps.workspaceRootService.getActiveRootPath(sessionId)),
    stream: (window, sourceSessionId, onRecoveryFailure) =>
      withEngineHookEvents(
        new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure, recovery: streamRecoveryStore }),
        sourceSessionId,
        deps.velarHookRuntime,
        'velar'
      ),
  })
}

/** 产品转录与分组的存储组装；旁分区清理与消息轮次语义由宿主提供。 */
export function assembleChatHistory() {
  const chatStateStore = new ChatStateStore({
    paths: storagePathService,
    isTurnInput: isConversationTurnInputMessage,
    sidePartitionPaths: (sessionId) => {
      return [
        storagePathService.getExecutionSpanLedgerPath(sessionId),
        storagePathService.getPromptAuditLedgerPath(sessionId),
      ]
    },
    sidePartitionDirectories: () => [
      storagePathService.getExecutionSpanPartitionPath(),
    ],
  })
  const chatFolderRegistryStore = new ChatFolderRegistryStore(() =>
    storagePathService.getChatFoldersRegistryPath()
  )
  const chatPayloadStore = new ChatPayloadStore({
    resolveArchivePath: (sessionId) => storagePathService.getSessionArchivePath(sessionId),
    compactToolResult: compactToolResultForDisplay,
    preserveRuntimePayloads: mergeContentAddressedToolResults,
  })
  const sessionSearchService = new SessionSearchService({
    state: chatStateStore,
    folders: chatFolderRegistryStore,
  })
  return { chatStateStore, chatFolderRegistryStore, chatPayloadStore, sessionSearchService }
}

/** 执行 span 与提示词审计的诊断装配，由历史服务统一关闭。 */
export function assembleExecutionDiagnostics() {
  const spans = new LedgerExecutionSpanScopeFactory({
    resolveLedgerPath: (id) => storagePathService.getExecutionSpanLedgerPath(id),
    resolvePromptAuditPath: (id) => storagePathService.getPromptAuditLedgerPath(id),
  })
  const observer: HistoryObserver = {
    name: 'execution-diagnostics',
    close: () => spans.close(),
  }
  const debugReader = new SessionDebugReader({
    spans: (id) => storagePathService.getExecutionSpanLedgerPath(id),
    prompts: (id) => storagePathService.getPromptAuditLedgerPath(id),
  })
  return { observer, spans, readSpanDebug: debugReader.read.bind(debugReader) }
}
