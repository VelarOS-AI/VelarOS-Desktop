import { assembleBrowserResources } from './browser'
import { streamRecoveryStore } from './SharedResources'
import { commandOutputStore } from './SharedResources'
import { cliService } from './Services'
import { assembleAppResources, initializeAppResources } from './resources'
import { assembleConversation } from './ConversationAssembly'
import { createExecutionChatConfigResolver } from '../../domain/rules/ModelExecutionChatConfig'
import { createWorkspaceRuntime } from '@main/platform/bootstrap/assembly/workspaces'
import { MemoryModId } from '@mods/memory/identity'
import { createMemoryRuntime, SessionMemoryCaptureStore } from '@mods/memory/main'
import { ProjectModId } from '@mods/project/identity'
import { ProjectCodeIndexLifecycle } from '@mods/project/main/code/indexing/ProjectCodeIndexLifecycle'
import { codeIntelligenceService } from '@mods/project/main/code/Runtime'
import { ProjectSurfaceService } from '@mods/project/main/project/Service'
import { createSystemRuntime, type SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import { ComputerUsePluginToolProvider } from '@plugins/computeruse/main/ComputerUsePluginToolProvider'
import { createLanceDbMemoryVectorBackend } from '@plugins/lancedb/main/MemoryVectorBackend'
import { AgentCapabilityApiVersion } from '@velaros-ai/agent/protocol/agent-capability'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Kernel } from '@velaros-ai/kernel/runtime'
import { MemoryVectorBackendId } from '@velaros-ai/memory/vector'
import { createModelKernelModule } from '@velaros-ai/model'
import type { ModelRuntimeCompositionApi } from '@velaros-ai/model'
import type { AppResourcePluginId, CloudAccountSnapshot } from '@velaros/ipc'
import { app } from 'electron'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'

import { createDesktopBundledAgentModSelection } from '../../../../mods'
import { selectDesktopBundledModMainContributions } from '../../../../mods/mainCatalog'
import {
  BundledDesktopModMainTrustPolicy,
  createDesktopModContributedPublicCapabilityResolver,
  createDesktopModMainLifecycleDispatcher,
  type DesktopModMainLifecycleDispatcher,
} from '../../../../mods/mainRegistry'
import { DesktopBrowserService } from '@mods/browser/main/DesktopBrowserService'
import { ProjectGitService } from '@mods/project/main/project/ProjectGitService'
import { AttachmentService } from '../../application/services/AttachmentService'
import type { CloudDeployment } from '../../domain/types/AccountTypes'
import { assembleFeedback } from './Services'
import { assembleHookState } from './HooksAssembly'
import { DesktopAgentModRuntime } from '../../../kernel/AgentModRuntime'
import type { ModCapabilityBrokerPorts } from '../../../kernel/ModCapabilityBroker'
import { DesktopModService } from '../../../kernel/ModService'
import { OfficialModMarketClient } from '../../../kernel/OfficialModMarketClient'
import { ModelService } from '../../application/services/ModelService'
import { httpClient } from './SharedResources'
import { storagePathService } from './SharedResources'
import {
  createDesktopAgentModPackReader,
  DesktopAgentModPackStore,
} from '../../../kernel/storage/AgentModPackStore'
import { DesktopKernelStateBackend } from '../../infrastructure/storage/DesktopKernelStateBackend'
import { assembleSpeech } from './Services'
import { ModToolProvider } from '../../../tools/ModToolProvider'
import { setAgentModToolCatalog } from '../../../tools/ToolCollections'

import { assembleAccount } from './account'
import { assembleUpdates } from './Updates'
import { assembleChat } from './chat'
import { assembleChatStores } from './chatStores'
import { assembleContextFoundation } from './context'
import { assembleConfiguration } from './Services'
import { assembleHooks } from './hooks'
import { assembleMemoryAdapter } from './memory'
import { assembleModPermissions } from './modPermissions'
import { assembleModMarkets, assembleSkillCatalog } from './skills'
import { assembleTools } from './tools'
import type { MemoryRuntime, ServiceBundle, SystemRuntime, WorkspaceRuntime } from './RuntimeTypes'

function isOnlineVelarManagedModelAvailable(snapshot: Nullable<CloudAccountSnapshot>): boolean {
  if (!snapshot || snapshot.runtime?.connection === 'offline-grace') return false
  return Boolean(
    snapshot.managedModels?.some(
      (managedModel) => managedModel.providerId === 'velaros' && managedModel.enabled
    ) || snapshot.managedModel?.enabled
  )
}

/** 按配置、宿主资源、聊天、扩展服务的依赖顺序装配；启动与关闭由 MainServices 管理。 */
class MainComposition {
  constructor(
    private readonly modelRuntime: ModelRuntimeCompositionApi,
    private readonly sessionPermissions: Pick<
      SessionPermissionServiceApi,
      'registerBrowserHandler'
    >,
    private readonly deploymentConfiguration: CloudDeployment,
    private readonly desktopActions: SystemRuntimeDesktopActions = {}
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
    const { systemNotificationService } = assembleContextFoundation(configService)

    const selectModel = createExecutionChatConfigResolver(
      this.modelRuntime.modelAdapterRegistry,
      this.modelRuntime.providerCollection
    )

    // Phase 1：分别组装账号与资源域，资源下载安装使用账号的下载端口。
    const account = assembleAccount({
      configService,
      deploymentConfiguration,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
    })
    const resources = assembleAppResources(configService, account.cloudAccountService)
    const feedbackService = assembleFeedback(account.cloudAccountService)

    // Phase 2：技能仓库。
    const { skillFileStore, modSkillProvider, bundledSkillProvider } = assembleSkillCatalog()

    // Phase 3：旧 Mod 工具注册表与内置工具引导器。
    const { toolRegistry, toolBootstrap } = assembleTools(this.modelRuntime.providerScriptRegistry)
    const isAppResourcePluginAvailable = (id: AppResourcePluginId): boolean =>
      resources.appResourcePluginService
        .listCatalog()
        .plugins.some((plugin) => plugin.id === id && plugin.status === 'available')
    const computerUsePluginTools = new ComputerUsePluginToolProvider()
    const synchronizeComputerUsePlugin = (): void => {
      if (isAppResourcePluginAvailable('computeruse'))
        toolRegistry.registerProvider(computerUsePluginTools)
      else toolRegistry.unregisterProvider(computerUsePluginTools.id)
    }
    resources.appResourcePluginInstaller.registerRuntimeSynchronizer(
      'computeruse',
      synchronizeComputerUsePlugin
    )
    synchronizeComputerUsePlugin()

    // Phase 4：领域 runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    // 这些领域对象早于 Agent Mod Loader 构造，惰性引用让它们在真正运行时问同一份激活真值。
    const agentModRuntimeRef: { current: Nullable<DesktopAgentModRuntime> } = { current: null }
    const projectCodeIndexLifecycle = new ProjectCodeIndexLifecycle(codeIntelligenceService, {
      isEnabled: () => agentModRuntimeRef.current?.isModActive(ProjectModId) === true,
    })
    const workspaceRuntime = createWorkspaceRuntime(configStore, {
      listProviders: () => systemRuntime.systemDomainService.listIntegrationDescriptors(),
      onSessionDeleted: (sessionId) => {
        velarHookRuntime.recordEvent({
          kind: 'session.deleted',
          source: 'velar',
          sessionId,
          payload: { source: 'system-service' },
        })
      },
      onProjectFilesChanged: (event) => {
        if (event.source === 'file-change-transaction') {
          projectCodeIndexLifecycle.scheduleProjectCodeGraphSync(event.rootPath)
        }
      },
    })
    const systemRuntime = createSystemRuntime(workspaceRuntime, this.desktopActions)
    const memoryRuntime = createMemoryRuntime()
    // Phase 5：聊天持久化与检索层。
    const { chatPayloadStore, chatStateStore, chatFolderRegistryStore, sessionSearchService } =
      assembleChatStores()

    // Velar Hooks 事件总线：网关/HTTP 晚于聊天门面才接线，总线本身按原装配序此处构造。
    const { velarHookRuntime, hookBridge, hookTaskDelivery, velarHookGuideRelay } =
      assembleHookState()
    const conversationRuntime = assembleConversation({
      configService,
      modelResolver: this.modelRuntime.agentModelResolver,
      selectModel,
      workspaceRootService: workspaceRuntime.workspaceRootService,
      velarHookRuntime,
    })

    // Phase 6：记忆适配器（三端口一处 mount）+ 后端分层装配（权威层 + 可摘的派生索引）。
    //
    // 语义派生索引由 LanceDB 插件注册：配置项与插件运行时同时可用才注入；基础 Memory Mod
    // 只保留权威层与文本检索，不拥有第二份向量增强入口。
    const memoryVectorIndex = configService.systemConfig.memory.derivedIndexBackends.includes(
      MemoryVectorBackendId
    )
      ? createLanceDbMemoryVectorBackend({
          configStore,
          providerCollection: this.modelRuntime.providerCollection,
          modelAdapterRegistry: this.modelRuntime.modelAdapterRegistry,
          httpClient,
          isManagedModelAvailable: () =>
            isOnlineVelarManagedModelAvailable(account.getCurrentCloudAccountSnapshot()),
        })
      : null
    const sessionMemoryCaptureStore = new SessionMemoryCaptureStore(
      storagePathService.getSessionMemoryCapturePath()
    )
    // 记忆适配器也复用这份惰性引用；采集/回忆发生在 warmup 完成后，
    // 届时 current 已绑到唯一 Loader。
    const { memoryAdapter, memoryStore } = assembleMemoryAdapter({
      memoryRuntime,
      configService,
      workspaceRuntime,
      isModActive: () => agentModRuntimeRef.current?.isModActive(MemoryModId) === true,
      derivedIndexBackends: memoryVectorIndex ? [memoryVectorIndex] : [],
      sessionCaptureStore: sessionMemoryCaptureStore,
    })
    // Phase 6.5：进程内 Kernel + Agent 领域 mod 装载器。
    //
    // 组合根注入持久授权与原生确认；pack 装载由 MainServices.warmup 统一触发。
    let permissionModService: Nullable<DesktopModService> = null
    const { modPermissionGrantStore, modPermissionBroker } = assembleModPermissions(
      (modId) => permissionModService?.acquireCapabilityLease(modId) ?? null
    )
    const kernelStateBackend = new DesktopKernelStateBackend((moduleId) =>
      storagePathService.getKernelModuleStateDatabasePath(moduleId)
    )
    const kernelRuntime = new Kernel({
      permissionBroker: modPermissionBroker,
      stateBackend: kernelStateBackend,
      lifecycleFailureMode: 'degrade',
      onLifecycleFailure: ({ phase, error }) => {
        Log.tag('DesktopKernel').warn(`kernel.${phase}_failed`, {
          error: error.message,
          hint:
            phase === 'start'
              ? 'Desktop continues without in-process Kernel capabilities; mods requiring them stay inactive.'
              : 'Desktop shutdown continues after Kernel capability cleanup failure.',
        })
      },
    })
    /**
     * 正式版只携带首次使用的核心 Mod；其余官方 Mod 进入远端市场。
     * DEV 装全量以便继续开发，打包应用严格消费 resources/mods/release-mods.json。
     * 市场身份只能由经过官方签名的 pack 激活，不能用同 id 的本地目录替代。
     */
    const bundledModSelection = createDesktopBundledAgentModSelection({
      includeDevelopmentMarketMods: !app.isPackaged,
    })
    const { runtimePacks, bundledPacks, optionalBundledModIds, marketModIds } = bundledModSelection
    const modMainContributions = selectDesktopBundledModMainContributions(
      runtimePacks.map(({ id }) => id)
    )
    const resolveContributedPublicOperation = createDesktopModContributedPublicCapabilityResolver({
      contributions: modMainContributions,
      trustPolicy: BundledDesktopModMainTrustPolicy,
    })
    const agentModPackStore = new DesktopAgentModPackStore(
      undefined,
      undefined,
      bundledPacks,
      optionalBundledModIds,
      marketModIds
    )
    const agentModRuntime = new DesktopAgentModRuntime({
      versions: {
        velarosVersion: kernelRuntime.version,
        agentApiVersion: AgentCapabilityApiVersion,
        shellVersion: app.getVersion(),
      },
      // 信任级由安装器盖章（验签通过才是 marketplace-signed），Loader 读到的 manifest 里
      // 那一栏因此是宿主的判定而不是 pack 作者的自述——T3 原生档的门这才关得住。
      reader: createDesktopAgentModPackReader(
        runtimePacks,
        (packDirectory) => agentModPackStore.resolveDiskTrust(packDirectory),
        {
          broker: modPermissionBroker,
        }
      ),
      // `ui.settings` 的下半身：声明 → 控件 → 落盘这条链早就通了，缺的是运行态读回来这一跳。
      // 落点经此端口按 mod 现取分片，值因此真的能改变行为，而不是一个面向第三方作者开放的死旋钮。
      modSettings: {
        read: (modId) => configService.readModSettings(modId),
        patch: (modId, values) => void configService.patchModSettings(modId, values),
      },
    })
    agentModRuntimeRef.current = agentModRuntime

    const browserResources = assembleBrowserResources(
      workspaceRuntime.workspaceRootService,
      this.sessionPermissions
    )
    // Pack 工具贡献进入同一注册表，技能贡献进入技能仓库。
    const modToolProvider = new ModToolProvider()
    agentModRuntime.bindSinks({
      prepare: (projection) => {
        const candidate = new ModToolProvider()
        const diagnostics = candidate.setSurface(projection.tools, projection.surface)
        if (diagnostics.length > 0)
          throw new AppError('VALIDATION', diagnostics.map((entry) => entry.message).join('\n'))
        toolRegistry.assertProviderRegistration(candidate)
      },
      surface: (surface) => {
        setAgentModToolCatalog(surface)
        toolRegistry.setAgentModSurface(surface)
      },
      tools: (records, surface) => {
        // 先落地（会筛掉缺绑定的条目并算出类别归属），再整体重注册 provider。
        const diagnostics = modToolProvider.setSurface(records, surface)
        toolRegistry.registerProvider(modToolProvider)
        return diagnostics
      },
      // 技能轴：整批重放（停用即该 mod 的技能从库中消失，免重启），回诊断进 mod 注册表页。
      // 技能轴另收一份宿主端口（设置分片读写）：贡献级停用位就落在那里。
      skills: (records, context) => modSkillProvider.setContributions(records, context),
    })
    // 能力模块由各领域包唯一拥有；Desktop 只注入本产品现成的 registry/runtime 实例。
    kernelRuntime.registerModule(
      createModelKernelModule({ registry: this.modelRuntime.modelAdapterRegistry })
    )
    // Phase 10：聊天门面（环境回合上下文聚合 + 执行协调器 + ChatService）。
    const {
      execution,
      chatService,
      browserPreviewService,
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
      browserResources,
      configService,
      isEngineRuntimeEnabled: () => true,
      workspaceRuntime,
      velarHookRuntime,
      memoryAdapter,
      memoryRuntime,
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
    // ModService 在 bundle 完整物化前就要交给 Hooks/市场装配；回调实际发生在 warmup 之后，
    // 因此先挂统一 dispatcher 的惰性引用，bundle 完成后再一次性绑定，避免每个 Mod 在这里分支。
    let modMainLifecycleDispatcher: Nullable<DesktopModMainLifecycleDispatcher> = null
    const modService = new DesktopModService(
      agentModPackStore,
      agentModRuntime,
      modPermissionGrantStore,
      {
        onActivated: (modId) => modMainLifecycleDispatcher?.onActivated(modId),
        onDisabled: (modId) => modMainLifecycleDispatcher?.onDisabled(modId),
        onUninstalled: async (modId) => {
          await modMainLifecycleDispatcher?.onUninstalled(modId)
          await modPermissionGrantStore.revokeAll(modId)
        },
      }
    )
    permissionModService = modService
    // Phase 11：Velar Hooks 引导中继 / 命令网关 / 本机 loopback HTTP 服务。
    const { velarHookCommandGateway, velarHookHttpServer } = assembleHooks({
      execution,
      hookBridge,
      hookTaskDelivery,
      velarHookGuideRelay,
      velarHookRuntime,
      browserPreviewService,
      chatService,
      sessionInspection,
      runtimeInspection,
      appResourcePluginService: resources.appResourcePluginService,
      appResourcePluginInstaller: resources.appResourcePluginInstaller,
      configService,
      modService,
      getOfficialPluginAccess: account.getOfficialPluginAccess,
      desktopActions: this.desktopActions,
    })

    // 两个市场，一个安装器：市场只管清单 / 下载 / 校验和，落盘全部走 modService.installStagedPack
    // （版本化寻址 + 一档回滚 + 两段式卸载）。构造放在 modService 之后是**依赖方向**的要求。
    const { skillMarketClient } = assembleModMarkets(modService)
    const officialModMarketClient = new OfficialModMarketClient({
      installer: modService,
      marketModIds,
      cacheRoot: () => storagePathService.getOfficialModMarketCacheDir(),
    })
    // 壳 UI 贡献的 `invoke-capability` 出口（蓝图 10.4）：四个端口在这里绑到真实的进程内
    // Kernel 与 mod 门面上——权限判定走 host 自己的 Ring 0 broker（未注入策略 = 默认 deny），
    // 装配层不提供任何「临时放行」的替代实现。
    const modCapabilityBroker: ModCapabilityBrokerPorts = {
      acquireOriginLease: (modId) => modService.acquireCapabilityLease(modId),
      acquirePermissionLease: (modId, permission) => {
        const lease = modPermissionGrantStore.createGrantLease(modId, permission)
        return { isCurrent: lease.isCurrent }
      },
      resolveCapability: (capabilityId) => kernelRuntime.resolveCallableCapability(capabilityId),
      requestPermission: (capabilityId, request, attribution) =>
        kernelRuntime.requestCapabilityPermission(capabilityId, request, attribution),
      resolveOrigin: async (modId) => modService.resolveShellCapabilityOrigin(modId),
      resolveContributedPublicOperation,
      audit: (entry) => {
        Log.tag('ModCapabilityBroker').info('mod.capability_invocation', { ...entry })
      },
    }

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    const services: ServiceBundle = {
      browserResources,
      engineChatService,
      browserPreviewService,
      assistanceService,
      sessionInspection,
      runtimeInspection,
      historyService,
      chatStateStore,
      chatFolderRegistryStore,
      chatPayloadStore,
      sessionSearchService,
      cliService,
      commandOutputStore,
      streamRecoveryStore,
      workspaceRootService: workspaceRuntime.workspaceRootService,
      kernelRuntime,
      kernelStateBackend,
      modMainContributions,
      agentModRuntime,
      modService,
      modCapabilityBroker,
      modPermissionGrantStore,
      cloudAccountService: account.cloudAccountService,
      productAnalyticsConsent: account.productAnalyticsConsent,
      desktopUpdateService: assembleUpdates(account.cloudAccountService),
      configService,
      providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
      // TODO[主链路-05]: ChatService 是 chat:send 进入业务层后的门面；它会按会话绑定交给 ConversationRuntime 或外部引擎。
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
      systemDomainService: systemRuntime.systemDomainService,
      workspaceDomainService: workspaceRuntime.workspaceDomainService,
      projectDiscoveryService: workspaceRuntime.projectDiscoveryService,
      browserService: new DesktopBrowserService(
        workspaceRuntime.workspaceRootService,
        browserResources.runtime
      ),
      projectGitService: new ProjectGitService(
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        configService,
        this.modelRuntime.agentModelResolver,
        workspaceRuntime.workspaceCollaborationCoordinator
      ),
      projectSurfaceService: new ProjectSurfaceService(
        projectCodeIndexLifecycle,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceRunAttribution
      ),
      memoryService: memoryAdapter.service,
      memoryStore,
      sessionMemoryCaptureStore,
      modelService: new ModelService({
        websiteOrigin: deploymentConfiguration.websiteOrigin,
        providerCollection: this.modelRuntime.providerCollection,
        providerModelCatalogService: this.modelRuntime.providerModelCatalogService,
      }),
      toolBootstrap,
      skillFileStore,
      modSkillProvider,
      bundledSkillProvider,
      officialModMarketClient,
      skillMarketClient,
      appResourcePluginInstaller: resources.appResourcePluginInstaller,
      appResourcePluginService: resources.appResourcePluginService,
      whisperTranscriptionService: assembleSpeech(),
      // 应用独立持有主聊天运行与关闭回执。
      conversationRuntime,
      modelResolver: this.modelRuntime.agentModelResolver,
    }
    modMainLifecycleDispatcher = createDesktopModMainLifecycleDispatcher({
      contributions: services.modMainContributions,
      services,
      trustPolicy: BundledDesktopModMainTrustPolicy,
    })
    return services
  }
}

export type { MemoryRuntime, ServiceBundle, SystemRuntime, WorkspaceRuntime }
export { MainComposition }
