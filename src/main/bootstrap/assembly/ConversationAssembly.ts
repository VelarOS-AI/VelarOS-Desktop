import { homedir } from 'node:os'
import { join } from 'node:path'
import { officialFeatureExecutable } from '../../infrastructure/storage/OfficialFeatureResources'

import { IpcChannel } from '@velaros/ipc'
import { nativeImage } from 'electron'

import { createImageRasterResizer } from '@velaros-ai/capabilities/images/local'
import type { MarkItDownLaunchSpec } from '@velaros-ai/capabilities/office'
import type { SessionsSpacePort } from '@velaros-ai/capabilities/sessions'
import type { WebSpacePort } from '@velaros-ai/capabilities/web'
import type { AgentModelResolverApi, ProviderModelCatalogApi } from '@velaros-ai/velaros/model'

import { AppError } from '@velaros-ai/velaros/core/error'

import { ScheduledTaskSessionPrefix } from '@shared/ScheduledTaskSchedule'
import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'

import { withHookStreamEvents } from '../../adapters/hooks/HookStreamEvents'
import { ChatStreamBridge } from '../../adapters/ipc/ChatStreamBridge'
import { typedIpc } from '../../adapters/ipc/IpcTransport'
import { showComputerOverlay } from '../../adapters/windows/ComputerOverlay'
import type { BuiltinFeatureAccess } from '../../application/runtime/BuiltinFeatureAccess'
import { ComputerControl } from '../../application/runtime/ComputerControl'
import { createConversationConfiguration } from '../../application/runtime/ConversationConfiguration'
import { createConversationMediaCatalog } from '../../application/runtime/ConversationMediaCatalog'
import { createConversationRuntime } from '../../application/runtime/ConversationRuntime'
import { createWorkerRunChanges } from '../../application/runtime/RunChangesWorker'
import {
  buildScheduledTaskWorkflow,
  runScheduledTask,
} from '../../application/runtime/ScheduledTaskRunner'
import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import type { BrowserFeature } from '../../application/services/BrowserFeature'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import { ConversationHandoffService } from '../../application/services/ConversationHandoffService'
import type { FeatureService } from '../../application/services/FeatureService'
import type { MemoryServiceApi } from '../../application/services/MemoryService'
import type { PeopleServiceApi } from '../../application/services/PeopleService'
import { ScheduledTaskService } from '../../application/services/ScheduledTaskService'
import type { ShellHostRegistryApi } from '../../application/services/ShellHostRegistry'
import type { WorkspaceRootServiceApi } from '../../application/services/WorkspaceRootService'
import type { ChatStateStoreApi } from '../../application/state/ChatStateStore'
import type { ExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { AgentFeedbackApi } from '../../domain/types/FeedbackTypes'
import { createCuaDriver } from '../../infrastructure/native/CuaDriver'
import { FeatureActionSandbox } from '../../adapters/windows/FeatureActionSandbox'
import type { StandardNodeRuntime } from '../../infrastructure/StandardNodeRuntime'
import { ConversationHandoffFiles } from '../../infrastructure/storage/ConversationHandoffFiles'
import startRunChangesWorker from '../runtime/runChanges.worker?nodeWorker'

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

const silentScheduledTaskStream = {
  unattended: true,
  handleEvent(): void {},
  handleExecutionState(): void {},
  flush(): Promise<void> {
    return Promise.resolve()
  },
}

/** 独立组装主聊天的模型配置、工作区和流交付。 */
export function assembleConversation(deps: {
  nodeRuntime: StandardNodeRuntime
  featureAccess: BuiltinFeatureAccess
  history: Pick<ChatStateStoreApi, 'loadOlderMessages' | 'getForkMessageCount'>
  people: Pick<PeopleServiceApi, 'get' | 'list'>
  access: Pick<SessionAccessApi, 'createExecutionLease' | 'revision' | 'subscribe'>
  configService: ConfigServiceApi
  modelResolver: AgentModelResolverApi
  providerCatalog: Pick<ProviderModelCatalogApi, 'listProviderModels'>
  selectModel: ExecutionChatConfigResolver
  workspaceRootService: WorkspaceRootServiceApi
  velarHookRuntime: VelarHookRuntimeApi
  shellHosts: ShellHostRegistryApi
  memory: MemoryServiceApi
  locateMarkItDown?: () => Nullable<MarkItDownLaunchSpec>
  features: FeatureService
  feedback: AgentFeedbackApi
  browser: Pick<BrowserFeature, 'current'>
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
  const handoffs = new ConversationHandoffService(deps.history, new ConversationHandoffFiles())
  const scheduledTasks: ScheduledTaskService = new ScheduledTaskService({
    activation: () => deps.featureAccess.signal('scheduled-tasks'),
    path: join(storagePathService.getDataRootDir(), 'scheduled-tasks.json'),
    run: (task, runId, signal, trigger) =>
      runScheduledTask(
        conversationRuntime,
        task,
        runId,
        signal,
        trigger,
        deps.workspaceRootService
      ),
    buildWorkflow: (task, trialRun, signal) =>
      buildScheduledTaskWorkflow(configuration, conversationRuntime, task, trialRun, signal),
    changed: () => typedIpc.renderer.broadcast(IpcChannel.ScheduledTasks_Changed, null),
  })
  const conversationRuntime = createConversationRuntime({
    scheduledTasks,
    resizeImage: createImageRasterResizer(nativeImage.createFromBuffer),
    handoff: (sessionId, directory, beforeMessageId, signal) =>
      handoffs.create(sessionId, directory, beforeMessageId, signal),
    initialForkHandoff: (sessionId, signal) => handoffs.createForFork(sessionId, signal),
    readForkHistory: (sessionId, beforeIndex, count, signal) =>
      handoffs.readForkHistory(sessionId, beforeIndex, count, signal),
    people: deps.people,
    featureAccess: deps.featureAccess,
    access: deps.access,
    analytics: productAnalyticsMetrics,
    features: deps.features,
    featureOperationRunner: new FeatureActionSandbox(),
    computer: new ComputerControl(() => {
      const root = deps.features.resourceRoot('computeruse')
      if (!root) throw new AppError('UNAVAILABLE', 'Computer Use Feature is unavailable')
      return createCuaDriver(officialFeatureExecutable(root, 'computeruse'))
    }, showComputerOverlay),
    mediaCatalog: createConversationMediaCatalog({
      readSystem: () => deps.configService.systemConfig,
      providerCatalog: deps.providerCatalog,
      modelResolver: deps.modelResolver,
    }),
    locateMarkItDown: deps.locateMarkItDown,
    feedback: deps.feedback,
    nodeExecutable: deps.nodeRuntime.executable,
    nodeExecutableIdentity: deps.nodeRuntime.ready ? 'velaros-desktop-bundled-node' : undefined,
    get pythonExecutable() {
      const root = deps.features.resourceRoot('python')
      return root ? officialFeatureExecutable(root, 'python') : undefined
    },
    nodePackagesDirectory: deps.nodeRuntime.packagesDirectory,
    shells: deps.shellHosts,
    dataDir: storagePathService.getConversationRuntimeDir(),
    configure: (request, signal) => configuration.configure(request, signal),
    projectRoots: (sessionId) =>
      deps.workspaceRootService.getOverview(sessionId).projectRoots.map((root) => root.path),
    // 项目绑定不改变执行目录，所有会话使用各自固定的基础目录。
    shellRoot: (sessionId) => deps.workspaceRootService.getExecutionRootPath(sessionId),
    environment: () => ({
      ...hostEnvironment,
      shell: shellEnvironment.getShellPath(),
      home: homedir(),
    }),
    memoryForRun: () => deps.memory.forRun(),
    // 人员会话共用各自的受控页面；展示视图不改变浏览器模块或执行绑定。
    web: deps.web,
    sessions: (request) => deps.sessions(request.sessionId),
    browser: (request) => deps.browser.current?.conversation(request.sessionId),
    get externalBrowser() {
      const browser = deps.browser.current
      return browser
        ? (sessionId: string) => browser.externalConversation(`external:${sessionId}`)
        : undefined
    },
    // 按本轮绑定项目归档主、子任务的提交补丁。
    runChanges: createWorkerRunChanges(
      startRunChangesWorker,
      storagePathService.getConversationRuntimeDir()
    ),
    stream: (sourceSessionId, onRecoveryFailure) => {
      if (sourceSessionId.startsWith(ScheduledTaskSessionPrefix)) return silentScheduledTaskStream
      return withHookStreamEvents(
        new ChatStreamBridge({
          publish: (envelope) => typedIpc.renderer.broadcast(IpcChannel.Chat_StreamEvent, envelope),
          sourceSessionId,
          onRecoveryFailure,
          recovery: streamRecoveryStore,
        }),
        sourceSessionId,
        deps.velarHookRuntime
      )
    },
  })
  return { conversationRuntime, scheduledTasks }
}
