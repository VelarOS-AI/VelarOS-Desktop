import { join } from 'node:path'

import { app } from 'electron'

import {
  createComputerHelperLocator,
  createComputerRuntime,
} from '@velaros-ai/capabilities/computer'
import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import { createLocalFileSearch } from '@velaros-ai/capabilities/project'
import { webOperations, type WebSpacePort } from '@velaros-ai/capabilities/web'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { type ModelRuntimeCompositionApi } from '@velaros-ai/velaros/model'

import { createPeerTaskDelivery } from '../../adapters/hooks/PeerTaskDelivery'
import { typedIpc } from '../../adapters/ipc/IpcTransport'
import { WebSearchPages } from '../../adapters/windows/WebSearchPages'
import { getVelarHookTargetWindow } from '../../adapters/windows/WindowIdentity'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { AgentFeedbackService } from '../../application/services/AgentFeedbackService'
import { AttachmentService } from '../../application/services/AttachmentService'
import { FeatureService } from '../../application/services/FeatureService'
import { MemoryService } from '../../application/services/MemoryService'
import { ModelService } from '../../application/services/ModelService'
import { PeopleService } from '../../application/services/PeopleService'
import { ProjectFileBrowser } from '../../application/services/ProjectFileBrowser'
import { ProjectGitStatusReader } from '../../application/services/ProjectGitStatusReader'
import { SessionPeersService } from '../../application/services/SessionPeersService'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'
import { createShellHostRegistry } from '../../application/services/ShellHostRegistry'
import { WebSearchSettingsService } from '../../application/services/WebSearchSettingsService'
import { createExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import type { CloudDeployment } from '../../domain/types/AccountTypes'
import { loadNodePtyTerminal } from '../../infrastructure/native/NodePtyTerminal'
import { fetchThroughSystemProxy } from '../../infrastructure/native/SystemHttpTransport'
import { FeatureImport } from '../../infrastructure/storage/FeatureImport'
import { FeedbackLogReader } from '../../infrastructure/storage/FeedbackLogReader'
import { GitHubPersonRepository } from '../../infrastructure/storage/GitHubPersonRepository'
import { PeopleStore } from '../../infrastructure/storage/PeopleStore'
import { PersonTemplateStore } from '../../infrastructure/storage/PersonTemplateStore'
import { PluginStore } from '../../infrastructure/storage/PluginStore'
import { WebEngineBackoffStore } from '../../infrastructure/storage/WebEngineBackoffStore'
import { WebSearchCredentialStore } from '../../infrastructure/storage/WebSearchCredentialStore'

import { assembleAccount } from './account'
import { assembleBrowser } from './browser'
import { assembleChat } from './chat'
import { assembleChatStores } from './chatStores'
import { cliService } from './cli'
import { assembleConversation } from './ConversationAssembly'
import { assembleHooks } from './hooks'
import { assembleHookState } from './HooksAssembly'
import type { DesktopActions, ServiceBundle } from './RuntimeTypes'
import { assembleConfiguration } from './Services'
import {
  appLocalSecureStorage,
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
      this.modelRuntime.localModelEnvironment.variables
    )

    const selectModel = createExecutionChatConfigResolver(this.modelRuntime.providerCollection)

    const account = assembleAccount({
      configService,
      deploymentConfiguration,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
    })

    const peopleDirectory = join(storagePathService.getDataRootDir(), 'storage', 'people')
    const people = new PeopleService({
      store: new PeopleStore(peopleDirectory),
      templates: { list: () => account.cloudAccountService.listPersonTemplates() },
      imported: new PersonTemplateStore(
        join(peopleDirectory, 'templates'),
        new GitHubPersonRepository(fetchThroughSystemProxy)
      ),
    })

    // 浏览器运行时一个进程一份；空间概览里的站点上下文从它读。
    const browserService = assembleBrowser({
      configService,
      sessionPermissions: this.sessionPermissions,
      pages: this.desktopActions.browserPages,
    })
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
      people,
      http: httpClient,
    })
    // 浏览器搜索与网页读取使用独立的无头页面分区。
    const webPages = new WebSearchPages()
    const webPort: WebSpacePort = {
      openPage: (signal) => webPages.openPage(signal),
      resolveRedirect: (url, signal) => webPages.resolveRedirect(url, signal),
      searchEngine: () => configService.browserConfig.searchEngine,
      fetchSearchApi: fetchThroughSystemProxy,
      engineBackoff: new WebEngineBackoffStore(storagePathService.getWebEngineBackoffPath()),
    }
    const webSearchSettings = new WebSearchSettingsService(
      new WebSearchCredentialStore(
        () => join(storagePathService.getConfigDir(), 'web-search-credentials.bin'),
        appLocalSecureStorage
      ),
      fetchThroughSystemProxy,
      (connection) =>
        webOperations.search(
          { query: 'VelarOS', limit: 1 },
          {
            abortSignal: AbortSignal.timeout(10_000),
            web: { ...webPort, searchApi: () => connection },
          }
        )
    )
    const pluginStore = new PluginStore(
      join(storagePathService.getDataRootDir(), 'plugins'),
      join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'), 'plugins')
    )
    const skills = assembleSkills(shellHosts)
    const featureDirectory = join(storagePathService.getDataRootDir(), 'features')
    const features = new FeatureService(
      skills,
      new FeatureImport(join(featureDirectory, 'staging')),
      pluginStore,
      account.cloudAccountService
    )
    const computerLocator = createComputerHelperLocator({
      resourceRoots: [
        app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'build/electron/resources'),
      ],
    })
    const computer = createComputerRuntime({
      resolveHelper: () => {
        const spec = computerLocator.resolve()
        return spec && { ...spec, helperScript: join(spec.runtimeDir, 'cua_helper.py') }
      },
    })
    const { conversationRuntime, scheduledTasks } = assembleConversation({
      history: chatStateStore,
      people,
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
      providerCatalog: this.modelRuntime.providerModelCatalogService,
      selectModel,
      workspaceRootService,
      velarHookRuntime,
      shellHosts,
      memory: memoryService,
      browser: browserService,
      web: {
        ...webPort,
        searchApi: () => webSearchSettings.getApiConnection(),
      },
      // 会话间通信的服务要读会话目录，得等聊天门面建好才建（见下面）；运行开始时才用到它
      sessions: (sessionId) => sessionPeers.forSession(sessionId),
    })
    // 一轮运行结束就不再给它开后台页面，开着的关掉。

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
        people,
      })
    // 界面投递会话间消息，运行时返回目标会话的结果。
    const sessionPeers = new SessionPeersService({
      catalog: () => sessionInspection.handleListHookSessions(),
      runtime: conversationRuntime,
      deliver: createPeerTaskDelivery({
        resolveWindow: getVelarHookTargetWindow,
        bridge: hookBridge,
        delivery: hookTaskDelivery,
        renderer: typedIpc.renderer,
        createLease: () => sessionAccess.createExecutionLease(),
      }),
      guide: createPeerTaskDelivery({
        resolveWindow: getVelarHookTargetWindow,
        bridge: hookBridge,
        delivery: hookTaskDelivery,
        renderer: typedIpc.renderer,
        createLease: () => sessionAccess.createExecutionLease(),
        execution: conversationRuntime,
        guide: true,
      }),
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
      browserService,
    })

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      scheduledTasks,
      webSearchSettings,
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
      streamRecoveryStore,
      workspaceRootService,
      browserService,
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
