import { homedir } from 'node:os'
import { join } from 'node:path'

import { app } from 'electron'

import { toOptional } from '@velaros-ai/velaros/core'
import type { AgentModelResolverApi } from '@velaros-ai/velaros/model'
import type { ComputerSpacePort } from '@velaros-ai/velaros/computer'
import type { MarkItDownLaunchSpec } from '@velaros-ai/velaros/office'
import type { SessionsSpacePort } from '@velaros-ai/velaros/sessions'
import type { SkillRegistryApi } from '@velaros-ai/velaros/skills'
import type { WebSpacePort } from '@velaros-ai/velaros/web'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'

import { withHookStreamEvents } from '../../adapters/hooks/HookStreamEvents'
import { ChatStreamBridge } from '../../adapters/ipc/ChatStreamBridge'
import { createConversationConfiguration } from '../../application/runtime/ConversationConfiguration'
import { createConversationRunChanges } from '../../application/runtime/ConversationRunChanges'
import { createConversationRuntime } from '../../application/runtime/ConversationRuntime'
import type { BrowserServiceApi } from '../../application/services/BrowserService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { AgentFeedbackApi } from '../../domain/types/FeedbackTypes'
import { resolveStandardNodeExecutable } from '../../infrastructure/StandardNodeRuntime'
import { ProjectRunCheckpoints } from '../../infrastructure/storage/ProjectRunCheckpoints'

import { cliService } from './cli'
import { productAnalyticsMetrics } from './RendererIntegration'
import { streamRecoveryStore } from './SharedResources'
import { shellEnvironment, storagePathService } from './SharedResources'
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
  computer?: ComputerSpacePort
  locateMarkItDown?: () => Nullable<MarkItDownLaunchSpec>
  skills: SkillRegistryApi
  feedback: AgentFeedbackApi
  browser: Pick<BrowserServiceApi, 'conversation' | 'getSite'>
  /** 网上查资料的无头页面。 */
  web: WebSpacePort
  /** 按会话绑好的会话间通信端口。 */
  sessions(sessionId: string): SessionsSpacePort
}) {
  const configuration = createConversationConfiguration({
    read: () => ({ chat: deps.configService.chatConfig, system: deps.configService.systemConfig }),
    selectModel: deps.selectModel,
    modelResolver: deps.modelResolver,
  })
  return createConversationRuntime({
    memoryBusy: (sessionId, busy) => deps.memory.capture.setBusy(sessionId, busy),
    deleteMemorySession: (sessionId) => deps.memory.capture.deleteSession(sessionId),
    analytics: productAnalyticsMetrics,
    skills: deps.skills,
    computer: deps.computer,
    locateMarkItDown: deps.locateMarkItDown,
    feedback: deps.feedback,
    nodeExecutable: resolveStandardNodeExecutable(),
    nodePackagesDirectory: app.isPackaged ? join(process.resourcesPath, 'node-runtime') : undefined,
    shells: deps.shellHosts,
    dataDir: storagePathService.getConversationRuntimeDir(),
    configure: (request, signal) => configuration.configure(request, signal),
    workspace: (sessionId) => toOptional(deps.workspaceRootService.getActiveRootPath(sessionId)),
    // 系统会话没有项目根，shell 在它的系统工作区里跑（与命令台同一个执行根）。
    shellRoot: (sessionId) => deps.workspaceRootService.getExecutionRootPath(sessionId),
    environment: () => ({
      ...hostEnvironment,
      shell: shellEnvironment.getShellPath(),
      home: homedir(),
    }),
    memory: (request, workspace) =>
      deps.memory.forRun({
        sessionId: request.sessionId,
        space: request.space,
        workspace,
        site: deps.browser.getSite(request.sessionId)?.url,
      }),
    // 每个会话都挂浏览器：浏览器工作区用界面上的内置浏览器，别的工作区用外部浏览器（优先接用户开着的 Chrome）。
    // 网上查资料、同一个对话里的会话互相交活：每个会话都挂，不常驻，要用时 import。
    web: deps.web,
    sessions: (request) => deps.sessions(request.sessionId),
    browser: (request) =>
      deps.browser.conversation(
        request.sessionId,
        spaceRegistry.resolve(request.space)?.toolScope === 'browser' ? 'embedded' : 'external'
      ),
    // 项目会话的本轮改动卡：git 走应用共用的 CLI 执行期，影子 index 放在会话存档区，随会话删除。
    runChanges: createConversationRunChanges(
      new ProjectRunCheckpoints({
        run: (request) => cliService.run(request),
        sessionDirectory: (sessionId) => storagePathService.getSessionArchiveDir(sessionId),
      })
    ),
    stream: (window, sourceSessionId, onRecoveryFailure) =>
      withHookStreamEvents(
        new ChatStreamBridge({
          window,
          sourceSessionId,
          onRecoveryFailure,
          recovery: streamRecoveryStore,
        }),
        sourceSessionId,
        deps.velarHookRuntime
      ),
  })
}
