import { join } from 'node:path'

import { IpcChannel } from '@velaros/ipc'
import BetterSqlite3 from 'better-sqlite3'
import { app } from 'electron'

import {
  createComputerHelperLocator,
  createComputerRuntime,
} from '@velaros-ai/capabilities/computer'
import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import { createLocalFileSearch } from '@velaros-ai/capabilities/project'
import { Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { type ModelRuntimeCompositionApi } from '@velaros-ai/velaros/model'

import { createPeerTaskDelivery } from '../../adapters/hooks/PeerTaskDelivery'
import { typedIpc } from '../../adapters/ipc/IpcTransport'
import { WebSearchPages } from '../../adapters/windows/WebSearchPages'
import { getVelarHookTargetWindow } from '../../adapters/windows/WindowIdentity'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { AgentFeedbackService } from '../../application/services/AgentFeedbackService'
import { AttachmentService } from '../../application/services/AttachmentService'
import { linkPreviewsToBackgroundPages } from '../../application/services/BrowserBackgroundPreviews'
import { FeatureService } from '../../application/services/FeatureService'
import { MemoryService } from '../../application/services/MemoryService'
import { ModelService } from '../../application/services/ModelService'
import { PeopleService } from '../../application/services/PeopleService'
import { ProjectFileBrowser } from '../../application/services/ProjectFileBrowser'
import { ProjectGitStatusReader } from '../../application/services/ProjectGitStatusReader'
import { SessionPeersService } from '../../application/services/SessionPeersService'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'
import { createShellHostRegistry } from '../../application/services/ShellHostRegistry'
import { TeamExecutionService } from '../../application/services/TeamExecutionService'
import { TeamService } from '../../application/services/TeamService'
import { findSessionTitle } from '../../domain/rules/InspectionCatalog'
import { createExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { CloudDeployment } from '../../domain/types/AccountTypes'
import { loadNodePtyTerminal } from '../../infrastructure/native/NodePtyTerminal'
import { FeatureImport } from '../../infrastructure/storage/FeatureImport'
import { FeatureStore } from '../../infrastructure/storage/FeatureStore'
import { FeedbackLogReader } from '../../infrastructure/storage/FeedbackLogReader'
import { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import { PluginStore } from '../../infrastructure/storage/PluginStore'
import { SystemPersonTemplateCatalog } from '../../infrastructure/storage/SystemPersonTemplateCatalog'
import { TeamStore } from '../../infrastructure/storage/TeamStore'
import { WebEngineBackoffStore } from '../../infrastructure/storage/WebEngineBackoffStore'

import { assembleAccount } from './account'
import { assembleBrowser, assembleBrowserPreview } from './browser'
import { assembleChat } from './chat'
import { assembleChatStores } from './chatStores'
import { cliService } from './cli'
import { assembleConversation } from './ConversationAssembly'
import { assembleHooks } from './hooks'
import { assembleHookState } from './HooksAssembly'
import type { DesktopActions, ServiceBundle } from './RuntimeTypes'
import { assembleConfiguration } from './Services'
import {
  httpClient,
  shellEnvironment,
  storagePathService,
  streamRecoveryStore,
} from './SharedResources'
import { assembleSkills } from './SkillsAssembly'
import { assembleUpdates } from './Updates'
import { createWorkspaceRootService } from './workspaces'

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
    private readonly desktopActions: DesktopActions
  ) {}

  /** 创建完整的主进程服务包；调用方只需要 warmup/register/dispose。 */
  public createServiceBundle(): ServiceBundle {
    const deploymentConfiguration = this.deploymentConfiguration

    const configService = assembleConfiguration(
      this.modelRuntime.providerCollection,
      this.modelRuntime.providerScriptRegistry,
      this.modelRuntime.localModelEnvironment.variables,
      (config) => this.desktopActions.setBrowserPreviewEnabled(config.previewWindowEnabled)
    )

    const selectModel = createExecutionChatConfigResolver(this.modelRuntime.providerCollection)

    const account = assembleAccount({
      configService,
      deploymentConfiguration,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
    })

    const people = new PeopleService({
      store: new PeopleStore(join(storagePathService.getDataRootDir(), 'storage', 'people')),
      templates: new SystemPersonTemplateCatalog(
        join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'people')
      ),
      account: account.currentAccountId,
      access: sessionAccess,
    })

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
    const { chatStateStore, chatFolderRegistryStore, sessionSearchService } = assembleChatStores()

    // Velar Hooks 事件总线：网关/HTTP 晚于聊天门面才接线，总线本身按原装配序此处构造。
    const { velarHookRuntime, hookBridge, hookTaskDelivery, velarHookGuideRelay } =
      assembleHookState()
    // 本机 shell 宿主全应用共用，后台任务才能活过一轮运行；交互式命令跑在 node-pty 的真终端里。
    const shellHosts = createShellHostRegistry(shellEnvironment, loadNodePtyTerminal)
    const memoryService = new MemoryService({
      root: storagePathService.getMemoryDir(),
      settings: () => configService.systemConfig.memory,
      account: account.currentAccountId,
      access: sessionAccess,
      people,
      http: httpClient,
    })
    // 网上查资料（velaros:web）：搜索与读网页跑在不显示的页面里，独立分区，搜索引擎跟设置走。
    const webPages = new WebSearchPages()
    const pluginStore = new PluginStore(
      join(storagePathService.getDataRootDir(), 'plugins'),
      join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'plugins')
    )
    const skills = assembleSkills(shellHosts)
    const featureDirectory = join(storagePathService.getDataRootDir(), 'features')
    const features = new FeatureService(
      skills,
      new FeatureStore(
        featureDirectory,
        createExclusiveSqliteLock(
          () => new BetterSqlite3(join(featureDirectory, 'lock.sqlite'), { timeout: 0 })
        )
      ),
      new FeatureImport(join(featureDirectory, 'staging')),
      pluginStore,
      account.cloudAccountService
    )
    const computerLocator = createComputerHelperLocator({
      resourceRoots: [
        app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build/electron/resources'),
      ],
    })
    const computer = createComputerRuntime({ resolveHelper: () => computerLocator.resolve() })
    const conversationRuntime = assembleConversation({
      history: chatStateStore,
      people,
      account: account.currentAccountId,
      access: sessionAccess,
      feedback: new AgentFeedbackService(account.cloudAccountService, {
        appVersion: app.getVersion(),
        logs: new FeedbackLogReader(storagePathService.getMainLogPath()),
      }),
      features,
      computer,
      locateMarkItDown: () => {
        const root = features.resourceRoot('markitdown')
        return root ? createMarkItDownLocator({ resourceRoots: [root] }).resolve() : null
      },
      configService,
      modelResolver: this.modelRuntime.agentModelResolver,
      selectModel,
      workspaceRootService,
      velarHookRuntime,
      shellHosts,
      memory: memoryService,
      browser: browserService,
      web: {
        openPage: (signal) => webPages.openPage(signal),
        resolveRedirect: (url, signal) => webPages.resolveRedirect(url, signal),
        searchEngine: () => configService.browserConfig.searchEngine,
        // Google 搜不通之后的退避跨重启记着
        engineBackoff: new WebEngineBackoffStore(storagePathService.getWebEngineBackoffPath()),
      },
      // 会话间通信的服务要读会话目录，得等聊天门面建好才建（见下面）；运行开始时才用到它
      sessions: (sessionId) => sessionPeers.forSession(sessionId),
      team: (request) => teamExecution.context(request),
    })
    // 一轮运行结束就不再给它开后台页面，开着的关掉。
    conversationRuntime.subscribeRunSettled((sessionId) => browserService.settleRun(sessionId))

    const teams = new TeamService({
      store: new TeamStore(join(storagePathService.getDataRootDir(), 'storage', 'teams')),
      people,
      account: account.currentAccountId,
      access: sessionAccess,
      dispatch: (request, signal) => teamExecution.dispatch(request, signal),
      cancel: async (sessionId) => {
        await conversationRuntime.resolve(sessionId).cancel()
      },
      onChanged: (team) => teamExecution.changed(team),
    })
    const teamExecution = new TeamExecutionService({
      teams,
      people,
      runtime: conversationRuntime,
      roots: workspaceRootService,
      browser: browserService,
      recovery: streamRecoveryStore,
      publish: (envelope) => typedIpc.renderer.broadcast(IpcChannel.Chat_StreamEvent, envelope),
      changed: () => typedIpc.renderer.broadcast(IpcChannel.Team_Changed, undefined),
      account: account.currentAccountId,
      access: sessionAccess,
    })

    // 聊天门面（ChatService 与会话检视）。
    const { chatService, assistanceService, sessionInspection, runtimeInspection, historyService } =
      assembleChat({
        selectModel,
        conversationRuntime,
        modelResolver: this.modelRuntime.agentModelResolver,
        configService,
        velarHookRuntime,
        chatStateStore,
        chatFolderRegistryStore,
        validateSession: (sessionId, snapshot) => teamExecution.assertSnapshot(sessionId, snapshot),
      })
    // 同一个对话里的会话互相交活、传话：消息经界面投（界面持有会话与对话的落盘），这一轮的结局从运行时回来。
    const sessionPeers = new SessionPeersService({
      catalog: () => sessionInspection.handleListHookSessions(),
      runtime: conversationRuntime,
      deliver: createPeerTaskDelivery({
        resolveWindow: getVelarHookTargetWindow,
        bridge: hookBridge,
        delivery: hookTaskDelivery,
        renderer: typedIpc.renderer,
        createLease: () => sessionAccess.createLease(),
      }),
      guide: createPeerTaskDelivery({
        resolveWindow: getVelarHookTargetWindow,
        bridge: hookBridge,
        delivery: hookTaskDelivery,
        renderer: typedIpc.renderer,
        createLease: () => sessionAccess.createLease(),
        execution: conversationRuntime,
        guide: true,
      }),
      browserSite: (sessionId) => toNullable(browserService.getSite(sessionId)?.url),
    })
    // 浏览器工作区的会话在后台跑、界面切走了：画中画看着它的后台页面。
    const { showBackgroundBrowserPreview, closeBrowserPreviewWindow } = this.desktopActions
    linkPreviewsToBackgroundPages({
      browser: browserService,
      sessionTitle: async (sessionId) =>
        findSessionTitle(await sessionInspection.handleListHookSessions(), sessionId),
      windows: { show: showBackgroundBrowserPreview, close: closeBrowserPreviewWindow },
    })
    // Velar Hooks 引导中继 / 命令网关 / 本机 loopback HTTP 服务。
    const velarHookHttpServer = assembleHooks({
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
      features,
      people,
      computer,
      assistanceService,
      runtimeInspection,
      historyService,
      chatStateStore,
      chatFolderRegistryStore,
      sessionSearchService,
      cliService,
      shellHosts,
      memoryService,
      teams,
      teamExecution,
      streamRecoveryStore,
      workspaceRootService,
      browserService,
      browserPreviewService,
      cloudAccountService: account.cloudAccountService,
      productAnalyticsConsent: account.productAnalyticsConsent,
      desktopUpdateService: assembleUpdates(account.cloudAccountService),
      configService,
      chatService,
      hookBridge,
      hookTaskDelivery,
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
    }
  }
}

export { MainComposition }
