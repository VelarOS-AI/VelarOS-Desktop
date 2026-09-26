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
import { createConversationRunChanges } from '../../application/runtime/ConversationRunChanges'
import { ProjectRunCheckpoints } from '../../infrastructure/storage/ProjectRunCheckpoints'
import { cliService } from './cli'
import { storagePathService } from './SharedResources'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import type { BrowserServiceApi } from '../../application/services/BrowserService'
import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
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
  browser: Pick<BrowserServiceApi, 'conversation' | 'getSite'>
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
    memory: (request, workspace) =>
      deps.memory.forRun({
        space: request.space,
        workspace,
        site: deps.browser.getSite(request.sessionId)?.url,
      }),
    // 只有浏览器空间的会话挂浏览器能力：受控页面只在浏览器空间的界面里显示。
    browser: (request) =>
      spaceRegistry.resolve(request.space)?.toolScope === 'browser'
        ? deps.browser.conversation(request.sessionId)
        : undefined,
    // 项目会话的本轮改动卡：git 走应用共用的 CLI 执行期，影子 index 放在会话存档区，随会话删除。
    runChanges: createConversationRunChanges(
      new ProjectRunCheckpoints({
        run: (request) => cliService.run(request),
        sessionDirectory: (sessionId) => storagePathService.getSessionArchiveDir(sessionId),
      })
    ),
    stream: (window, sourceSessionId, onRecoveryFailure) =>
      withHookStreamEvents(
        new ChatStreamBridge({ window, sourceSessionId, onRecoveryFailure, recovery: streamRecoveryStore }),
        sourceSessionId,
        deps.velarHookRuntime
      ),
  })
}
