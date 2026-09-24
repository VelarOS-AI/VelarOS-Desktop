import { streamRecoveryStore } from './SharedResources'
import type { AgentModelResolverApi } from '@velaros-ai/model'
import { toOptional } from '@velaros-ai/core'
import { withHookStreamEvents } from '../../adapters/hooks/HookStreamEvents'
import { ChatStreamBridge } from '../../adapters/ipc/ChatStreamBridge'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import { createConversationConfiguration } from '../../application/runtime/ConversationConfiguration'
import { createConversationRuntime } from '../../application/runtime/ConversationRuntime'
import { storagePathService } from './SharedResources'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import { createDesktopScriptRunner } from '../../infrastructure/process/ScriptRunner'
import workerPath from '../../infrastructure/process/script-worker.ts?modulePath'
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
    // 系统会话没有项目根，shell 在它的系统工作区里跑（与命令台同一个执行根）。
    shellRoot: (sessionId) => deps.workspaceRootService.getExecutionRootPath(sessionId),
    memory: (request, workspace) => deps.memory.forRun(request, workspace),
    stream: (window, sourceSessionId, onRecoveryFailure) =>
      withHookStreamEvents(
        new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure, recovery: streamRecoveryStore }),
        sourceSessionId,
        deps.velarHookRuntime
      ),
  })
}
