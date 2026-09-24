import { streamRecoveryStore } from './SharedResources'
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
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import { createDesktopScriptRunner } from '../../infrastructure/process/ScriptRunner'
import workerPath from '../../infrastructure/process/script-worker.ts?modulePath'
import { mergeContentAddressedToolResults } from '../../domain/rules/HistoryPayloads'
import { isConversationTurnInputMessage } from '@velaros/ipc/protocol'
import { ChatFolderRegistryStore } from '../../application/state/ChatFolderRegistryStore'
import { ChatStateStore } from '../../application/state/ChatStateStore'
import { ChatPayloadStore } from '../../application/state/ChatPayloadStore'
import { SessionSearchService } from '../../application/services/SessionSearchService'
/** 独立组装主聊天的模型配置、工作区和流交付。 */
export function assembleConversation(deps: {
  configService: ConfigServiceApi
  modelResolver: AgentModelResolverApi
  selectModel: ExecutionChatConfigResolver
  workspaceRootService: WorkspaceRootServiceApi
  velarHookRuntime: VelarHookRuntimeApi
  shellHosts: ShellHostRegistryApi
  memory: MemoryServiceApi
}) {
  const configuration = createConversationConfiguration({
    read: () => ({ chat: deps.configService.chatConfig, system: deps.configService.systemConfig }),
    selectModel: deps.selectModel,
    modelResolver: deps.modelResolver,
  })
  return createConversationRuntime({
    runner: createDesktopScriptRunner({ workerPath }),
    shells: deps.shellHosts,
    dataDir: storagePathService.getConversationRuntimeDir(),
    configure: (request, signal) => configuration.configure(request, signal),
    workspace: (sessionId) => toOptional(deps.workspaceRootService.getActiveRootPath(sessionId)),
    memory: (request, workspace) => deps.memory.forRun(request, workspace),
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
    // 旧执行账本与提示词审计随会话一起删除；新运行时的上下文在 Platform 会话目录里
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
    // 新运行时不再产生旧式工具结果；旧会话的结果在当初保存时已经压缩过，按原样读写
    compactToolResult: (value) => value,
    preserveRuntimePayloads: mergeContentAddressedToolResults,
  })
  const sessionSearchService = new SessionSearchService({
    state: chatStateStore,
    folders: chatFolderRegistryStore,
  })
  return { chatStateStore, chatFolderRegistryStore, chatPayloadStore, sessionSearchService }
}
