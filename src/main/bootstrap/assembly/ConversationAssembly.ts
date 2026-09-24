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
const PlatformNames: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: 'Linux',
}
/** 给模型看的操作系统：产品名、系统版本与架构，例如 macOS 26.3.1 (arm64)；进程内不变，装配时算一次。 */
const hostEnvironment = {
  os: `${PlatformNames[process.platform] ?? process.platform} ${process.getSystemVersion()} (${process.arch})`,
}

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
    environment: () => hostEnvironment,
    memory: (request, workspace) => deps.memory.forRun(request, workspace),
    stream: (window, sourceSessionId, onRecoveryFailure) =>
      withHookStreamEvents(
        new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure, recovery: streamRecoveryStore }),
        sourceSessionId,
        deps.velarHookRuntime
      ),
  })
}
