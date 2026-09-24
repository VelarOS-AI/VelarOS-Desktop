import { shellEnvironment, storagePathService, streamRecoveryStore } from './SharedResources'
import { cliService } from './Services'
import { assembleAppResources, initializeAppResources } from './resources'
import { assembleConversation } from './ConversationAssembly'
import { createExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import { createWorkspaceRootService } from './workspaces'
import type { ModelRuntimeCompositionApi } from '@velaros-ai/model'
import type { AppResourcePluginId } from '@velaros/ipc'

import { createLocalFileSearch } from '@velaros-ai/velaros/files/local'
import { AttachmentService } from '../../application/services/AttachmentService'
import { ProjectFileBrowser } from '../../application/services/ProjectFileBrowser'
import { ProjectGitStatusReader } from '../../application/services/ProjectGitStatusReader'
import { createShellHostRegistry } from '../../application/services/ShellHostRegistry'
import { MemoryService } from '../../application/services/MemoryService'
import type { CloudDeployment } from '../../domain/types/AccountTypes'
import { assembleFeedback } from './Services'
import { assembleHookState } from './HooksAssembly'
import { ModelService } from '../../application/services/ModelService'
import { assembleSpeech } from './Services'

import { assembleAccount } from './account'
import { assembleUpdates } from './Updates'
import { assembleChat } from './chat'
import { assembleChatStores } from './chatStores'
import { assembleConfiguration } from './Services'
import { assembleHooks } from './hooks'
import type { DesktopActions, ServiceBundle } from './RuntimeTypes'

/**
 * 按配置、宿主资源、聊天、Hook 的依赖顺序装配；启动与关闭由 MainServices 管理。
 *
 * 主聊天、文件与命令能力由当前 Platform 会话持有。旧 Mod 宿主、工具注册表、技能、记忆、
 * 浏览器运行时与项目 Mod 服务已断开，之后按领域逐一接到当前 Platform。
 */
class MainComposition {
  constructor(
    private readonly modelRuntime: ModelRuntimeCompositionApi,
    private readonly deploymentConfiguration: CloudDeployment,
    private readonly desktopActions: DesktopActions = {}
  ) {}

  /** 创建完整的主进程服务包；调用方只需要 warmup/register/dispose。 */
  public createServiceBundle(): ServiceBundle {
    const deploymentConfiguration = this.deploymentConfiguration

    const { configStore, configService } = assembleConfiguration(
      this.modelRuntime.providerCollection,
      this.modelRuntime.providerScriptRegistry,
      this.modelRuntime.localModelEnvironment.variables
    )
    initializeAppResources(configService)

    const selectModel = createExecutionChatConfigResolver(
      this.modelRuntime.modelAdapterRegistry,
      this.modelRuntime.providerCollection
    )

    // 账号与资源域分别组装，资源下载安装使用账号的下载端口。
    const account = assembleAccount({
      configService,
      deploymentConfiguration,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
    })
    const resources = assembleAppResources(configService, account.cloudAccountService)
    assembleFeedback(account.cloudAccountService)
    const isAppResourcePluginAvailable = (id: AppResourcePluginId): boolean =>
      resources.appResourcePluginService
        .listCatalog()
        .plugins.some((plugin) => plugin.id === id && plugin.status === 'available')

    const workspaceRootService = createWorkspaceRootService(configStore, {
      onSessionDeleted: (sessionId) => {
        velarHookRuntime.recordEvent({
          kind: 'session.deleted',
          source: 'velar',
          sessionId,
          payload: { source: 'system-service' },
        })
      },
    })
    // 聊天持久化与检索层。
    const { chatPayloadStore, chatStateStore, chatFolderRegistryStore, sessionSearchService } =
      assembleChatStores()

    // Velar Hooks 事件总线：网关/HTTP 晚于聊天门面才接线，总线本身按原装配序此处构造。
    const { velarHookRuntime, hookBridge, hookTaskDelivery, velarHookGuideRelay } =
      assembleHookState()
    // 本机 shell 宿主全应用共用，后台任务才能活过一轮运行。
    const shellHosts = createShellHostRegistry(shellEnvironment)
    const memoryService = new MemoryService({
      root: storagePathService.getMemoryDir(),
      enabled: () => configService.systemConfig.memory.enabled,
    })
    const conversationRuntime = assembleConversation({
      configService,
      modelResolver: this.modelRuntime.agentModelResolver,
      selectModel,
      workspaceRootService,
      velarHookRuntime,
      shellHosts,
      memory: memoryService,
    })

    // 聊天门面（执行路由 + ChatService）。
    const {
      execution,
      chatService,
      assistanceService,
      sessionInspection,
      runtimeInspection,
      engineChatService,
      historyService,
      engineSessionLedger,
      engineSessionService,
    } = assembleChat({
      conversationRuntime,
      modelResolver: this.modelRuntime.agentModelResolver,
      configService,
      isEngineRuntimeEnabled: () => true,
      velarHookRuntime,
      chatPayloadStore,
      chatStateStore,
      chatFolderRegistryStore,
    })

    resources.appResourcePluginInstaller.registerRuntimeSynchronizer('claude-agent', async () => {
      if (!isAppResourcePluginAvailable('claude-agent'))
        await engineChatService.stopPlugin('claude-code')
    })
    resources.appResourcePluginInstaller.registerRuntimeSynchronizer('codex-agent', async () => {
      if (!isAppResourcePluginAvailable('codex-agent')) await engineChatService.stopPlugin('codex')
    })
    // Velar Hooks 引导中继 / 命令网关 / 本机 loopback HTTP 服务。
    const { velarHookCommandGateway, velarHookHttpServer } = assembleHooks({
      execution,
      hookBridge,
      hookTaskDelivery,
      velarHookGuideRelay,
      velarHookRuntime,
      chatService,
      sessionInspection,
      runtimeInspection,
      appResourcePluginService: resources.appResourcePluginService,
      appResourcePluginInstaller: resources.appResourcePluginInstaller,
      configService,
      getOfficialPluginAccess: account.getOfficialPluginAccess,
      desktopActions: this.desktopActions,
    })

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      engineChatService,
      assistanceService,
      sessionInspection,
      runtimeInspection,
      historyService,
      chatStateStore,
      chatFolderRegistryStore,
      chatPayloadStore,
      sessionSearchService,
      cliService,
      shellHosts,
      memoryService,
      streamRecoveryStore,
      workspaceRootService,
      cloudAccountService: account.cloudAccountService,
      productAnalyticsConsent: account.productAnalyticsConsent,
      desktopUpdateService: assembleUpdates(account.cloudAccountService),
      configService,
      providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
      chatService,
      engineSessionLedger,
      engineSessionService,
      velarHookRuntime,
      hookBridge,
      hookTaskDelivery,
      velarHookCommandGateway,
      velarHookHttpServer,
      velarHookGuideRelay,
      attachmentService: new AttachmentService(),
      projectFileBrowser: new ProjectFileBrowser(workspaceRootService, createLocalFileSearch()),
      projectGitStatusReader: new ProjectGitStatusReader(workspaceRootService, (request) =>
        cliService.run(request)
      ),
      modelService: new ModelService({
        websiteOrigin: deploymentConfiguration.websiteOrigin,
        providerCollection: this.modelRuntime.providerCollection,
        providerModelCatalogService: this.modelRuntime.providerModelCatalogService,
      }),
      appResourcePluginInstaller: resources.appResourcePluginInstaller,
      appResourcePluginService: resources.appResourcePluginService,
      whisperTranscriptionService: assembleSpeech(),
      // 应用独立持有主聊天运行与关闭回执。
      conversationRuntime,
      modelResolver: this.modelRuntime.agentModelResolver,
    }
  }
}

export type { ServiceBundle }
export { MainComposition }
