import { shellEnvironment, storagePathService, streamRecoveryStore } from './SharedResources'
import { cliService } from './cli'
import { assembleConversation } from './ConversationAssembly'
import { createExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import { createWorkspaceRootService } from './workspaces'
import { assembleBrowser, assembleBrowserPreview } from './browser'
import { linkPreviewsToBackgroundPages } from '../../application/services/BrowserBackgroundPreviews'
import type { ModelRuntimeCompositionApi } from '@velaros-ai/model'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'

import { createLocalFileSearch } from '@velaros-ai/velaros/files/local'
import { AttachmentService } from '../../application/services/AttachmentService'
import { ProjectFileBrowser } from '../../application/services/ProjectFileBrowser'
import { ProjectGitStatusReader } from '../../application/services/ProjectGitStatusReader'
import { createShellHostRegistry } from '../../application/services/ShellHostRegistry'
import { loadNodePtyTerminal } from '../../infrastructure/native/NodePtyTerminal'
import { MemoryService } from '../../application/services/MemoryService'
import type { CloudDeployment } from '../../domain/types/AccountTypes'
import { assembleFeedback } from './Services'
import { assembleHookState } from './HooksAssembly'
import { findSessionTitle } from '../../domain/rules/InspectionCatalog'
import { ModelService } from '../../application/services/ModelService'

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
 * 主聊天、文件、命令与浏览器能力由当前 Platform 会话持有；Desktop 只装配宿主一侧的资源。
 */
class MainComposition {
  constructor(
    private readonly modelRuntime: ModelRuntimeCompositionApi,
    private readonly deploymentConfiguration: CloudDeployment,
    private readonly sessionPermissions: Pick<
      SessionPermissionServiceApi,
      'registerBrowserHandler'
    >,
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

    const selectModel = createExecutionChatConfigResolver(
      this.modelRuntime.modelAdapterRegistry,
      this.modelRuntime.providerCollection
    )

    const account = assembleAccount({
      configService,
      deploymentConfiguration,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
    })
    assembleFeedback(account.cloudAccountService)

    // 浏览器运行时一个进程一份；空间概览里的站点上下文从它读。
    const browserService = assembleBrowser({
      configService,
      sessionPermissions: this.sessionPermissions,
    })
    const browserPreviewService = assembleBrowserPreview({ browser: browserService })
    const workspaceRootService = createWorkspaceRootService({
      browserSite: (sessionId) => browserService.getSite(sessionId),
      onSessionDeleted: (sessionId) => {
        // 会话删掉后它的页面没人看得到了：关掉页面、清掉站点；关不掉记日志，不拦删除。
        browserService.leaveSite(sessionId).catch((error: unknown) =>
          Log.tag('MainComposition').warn('删除会话时没能关掉它的浏览器页面', {
            sessionId,
            error: AppError.getMessage(error),
          })
        )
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
    // 本机 shell 宿主全应用共用，后台任务才能活过一轮运行；交互式命令跑在 node-pty 的真终端里。
    const shellHosts = createShellHostRegistry(shellEnvironment, loadNodePtyTerminal)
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
      browser: browserService,
    })
    // 一轮运行结束就不再给它开后台页面，开着的关掉。
    conversationRuntime.subscribeRunSettled((sessionId) => browserService.settleRun(sessionId))

    // 聊天门面（ChatService 与会话检视）。
    const { chatService, assistanceService, sessionInspection, runtimeInspection, historyService } =
      assembleChat({
        conversationRuntime,
        modelResolver: this.modelRuntime.agentModelResolver,
        configService,
        velarHookRuntime,
        chatPayloadStore,
        chatStateStore,
        chatFolderRegistryStore,
      })
    // 浏览器工作区的会话在后台跑、界面切走了：画中画看着它的后台页面。
    const { showBackgroundBrowserPreview, closeBrowserPreviewWindow } = this.desktopActions
    if (showBackgroundBrowserPreview && closeBrowserPreviewWindow)
      linkPreviewsToBackgroundPages({
        browser: browserService,
        sessionTitle: async (sessionId) =>
          findSessionTitle(await sessionInspection.handleListHookSessions(), sessionId),
        windows: { show: showBackgroundBrowserPreview, close: closeBrowserPreviewWindow },
      })
    // Velar Hooks 引导中继 / 命令网关 / 本机 loopback HTTP 服务。
    const { velarHookCommandGateway, velarHookHttpServer } = assembleHooks({
      execution: conversationRuntime,
      hookBridge,
      hookTaskDelivery,
      velarHookGuideRelay,
      velarHookRuntime,
      chatService,
      sessionInspection,
      runtimeInspection,
      configService,
      hasOfficialMemberAccess: account.hasOfficialMemberAccess,
      desktopActions: this.desktopActions,
      browserPreview: browserPreviewService,
    })

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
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
      browserService,
      browserPreviewService,
      cloudAccountService: account.cloudAccountService,
      productAnalyticsConsent: account.productAnalyticsConsent,
      desktopUpdateService: assembleUpdates(account.cloudAccountService),
      configService,
      providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
      chatService,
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
      // 应用独立持有主聊天运行与关闭回执。
      conversationRuntime,
      modelResolver: this.modelRuntime.agentModelResolver,
    }
  }
}

export type { ServiceBundle }
export { MainComposition }
