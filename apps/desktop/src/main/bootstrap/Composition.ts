import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { app, BrowserWindow, dialog, Notification, powerMonitor, shell } from 'electron'
import { autoUpdater } from 'electron-updater'

import {
  AgentPermissionPolicy,
  ChatMessageHelper,
  ContextAttentionSessionRegistry,
} from '@velaros/agent-runtime'
import { appResourceRuntime, isEmpty, isNonBlankString,isPresent, Log, toNullable, toOptional } from '@velaros/core'
import { isAppResourcePluginId } from '@velaros/core/constants/appResourcePlugins'
import { registerProviderScriptManifests } from '@velaros/core/constants/chat'
import { resolveWorkspaceSpaceKind } from '@velaros/core/constants/typedFieldAsserts'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type {
  ChatProviderId,
  CloudAccountSnapshot,
  UserActionCardResult,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import { onTurnContextAppend } from '@velaros/core/utils/TurnContextLedger'
import { buildMainSettingsWindowRoute, IpcChannel } from '@velaros/ipc'
import { providerScriptRegistry, velarCloudModelRuntime } from '@velaros/model-runtime'

import { CloudAccountService } from '../account/CloudAccountService'
import { CloudEndpointResolver, type CloudMarket } from '../account/CloudEndpointResolver'
import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { createContextAttentionReplayRecorderFactory } from '../agent/context/ContextAttentionReplayWiring'
import { customAgentFileStore } from '../agent/custom-agents/CustomAgentFileStore'
import { CustomAgentMarketClient } from '../agent/custom-agents/CustomAgentMarketClient'
import { FlaggedTaskService } from '../agent/FlaggedTaskService'
import { migrateLegacyConfigSkills } from '../agent/skills/LegacySkillMigration'
import { skillFileStore } from '../agent/skills/SkillFileStore'
import { SkillMarketClient } from '../agent/skills/SkillMarketClient'
import { ChatContextRetrievalService } from '../chat/ContextRetrievalService'
import { ChatExecutionCoordinator } from '../chat/ExecutionCoordinator'
import { PureChatExecutionService } from '../chat/PureChatExecutionService'
import { ChatService } from '../chat/Service'
import { SessionSearchService } from '../chat/SessionSearchService'
import { createBrowserCurrentPageSource } from '../chat/turncontext/BrowserCurrentPageSource'
import { ChatTurnContextFanIn } from '../chat/turncontext/FanIn'
import { createProjectRootsSource } from '../chat/turncontext/ProjectRootsSource'
import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import { ConfigService } from '../config/Service'
import { ConfigStore } from '../config/Store'
import type { VelarOSDeploymentConfiguration } from '../EnvSchema'
import { env, readVelarOSDeploymentConfiguration } from '../EnvSchema'
import { ExecutionEventBus } from '../execution/Events'
import { createExecutionRuntime } from '../execution/Runtime'
import { ExternalAgentBridgeService } from '../external-agent/ExternalAgentBridgeService'
import {
  bindProviderWorkspaceTarget,
  createProviderProjectWorkspaceTarget,
  resolveProviderWorkspaceTargets,
} from '../external-agent/ProviderWorkspaceCatalog'
import { WebConversationToolService } from '../external-agent/WebConversationToolService'
import { velarHookBridgePing, velarHookBridgeReady } from '../hooks/VelarHookBridgeReady'
import { VelarHookCommandGateway } from '../hooks/VelarHookCommandGateway'
import { VelarHookGuideRelay } from '../hooks/VelarHookGuideRelay'
import { VelarHookHttpServer } from '../hooks/VelarHookHttpServer'
import { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import { typedIpc } from '../ipc/TypedIpc'
import { createKnowledgeRuntime } from '../knowledge/Runtime'
import { KnowledgeService } from '../knowledge/Service'
import { MemoryEvidenceBridge } from '../memory/EvidenceBridge'
import { createMemoryRuntime } from '../memory/Runtime'
import { MemoryService } from '../memory/Service'
import { MemoryTurnRecallCoordinator } from '../memory/TurnRecallCoordinator'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import { ModelService } from '../model/Service'
import { PetButlerService } from '../pet/PetButlerService'
import { PetProactiveCompanionService } from '../pet/PetProactiveCompanionService'
import { buildPetSoulContext } from '../pet/PetSoulContext'
import { RealtimeAudioService } from '../realtimeAudio/Service'
import {
  AirJellyDefaultChatModel,
  AirJellyInjectorRuntime,
} from '../resources/AirJellyInjectorRuntime'
import { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import { AppResourcePluginService } from '../resources/AppResourcePluginService'
import { AgentScheduledTaskRunner } from '../scheduler/AgentTaskRunner'
import { scheduledTaskChatStream } from '../scheduler/ScheduledTaskChatStream'
import { ScheduledTaskModelLedgerSummarizer } from '../scheduler/ScheduledTaskLedgerSummarizer'
import { ScheduledTaskRepository } from '../scheduler/ScheduledTaskRepository'
import { ScheduledTaskService } from '../scheduler/ScheduledTaskService'
import { CloudAccountTokenStore } from '../storage/account/CloudAccountTokenStore'
import { DesktopRoutingManifestStore } from '../storage/account/DesktopRoutingManifestStore'
import { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import { ChatPayloadStore } from '../storage/chat/PayloadStore'
import { ChatStateStore } from '../storage/chat/StateStore'
import { httpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'
import { ExternalAgentBridgeCredentialStore } from '../storage/external-agent/ExternalAgentBridgeCredentialStore'
import { VelarHookEndpointStore } from '../storage/hooks/VelarHookEndpointStore'
import { writeWindowCaptureArtifact } from '../storage/hooks/WindowCaptureArtifactStore'
import { PetProactiveStateStore } from '../storage/pet/PetProactiveStateStore'
import { webAgentBridgeArtifactStore } from '../storage/resources/WebAgentBridgeArtifactStore'
import { ScheduledTaskLedgerFileStore } from '../storage/scheduler/ScheduledTaskLedgerStore'
import { ScheduledTaskTranscriptFileStore } from '../storage/scheduler/ScheduledTaskTranscriptStore'
import { RealtimeAudioCredentialStore } from '../storage/speech/RealtimeAudioCredentialStore'
import { WhisperTranscriptionService } from '../storage/speech/WhisperTranscriptionService'
import { SystemNotificationService } from '../system/notifications/SystemNotificationService'
import { createSystemRuntime, type SystemRuntimeDesktopActions } from '../system/Runtime'
import { SystemService } from '../system/service/SystemService'
import { BuiltinProvider } from '../tools/BuiltinProvider'
import { bindFlaggedTaskService } from '../tools/collections/builtin/FlagTask.tool'
import { bindPetButlerControl } from '../tools/collections/builtin/PetButler.tool'
import { ToolService } from '../tools/Service'
import { ToolBootstrap } from '../tools/ToolBootstrap'
import { ToolRegistry } from '../tools/ToolRegistry'
import { DesktopUpdateService } from '../updates/DesktopUpdateService'
import { InstalledDesktopUpdateChannel } from '../updates/InstalledUpdateChannel'
import { createWorkspaceRuntime } from '../workspace/Runtime'
import { ProjectMemoryLifecycle } from '../workspace/workbench/ProjectMemoryLifecycle'
import { WorkbenchService } from '../workspace/workbench/Service'

import { resolveApplicationEdition } from './ApplicationIdentity'
import type {
  KnowledgeRuntime,
  MemoryRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
} from './RuntimeTypes'

function resolveCloudMarket(): CloudMarket {
  if (env.VELAROS_MARKET !== 'auto') return env.VELAROS_MARKET
  const locale = app.getLocale().toLowerCase()
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
  return locale === 'zh-cn' || timeZone === 'Asia/Shanghai' ? 'cn' : 'global'
}

/**
 * 主进程依赖组装器。
 *
 * ## Chat 相关 wiring（createServiceBundle 内）
 * ```
 * ChatStateStore / ChatPayloadStore / ActiveContextStore
 *   → ContextRetrievalService(session)
 *   → SessionSearchService(stateStore)
 *
 * createExecutionRuntime(…, activeContextStore, chatPayloadStore, contextRetrievalService)
 *   → ExecutionService + SoloExecutionService + AgentRunner
 *
 * ChatExecutionCoordinator(solo, ChatMessageHelper, AgentPermissionPolicy, config)
 * ChatService(execution, coordinator, stores…, contextRetrieval, sessionSearch)
 * ```
 *
 * IPC 层在 MainServices 注册 {@link ChatIpc}，不经过 Composition。
 */
class MainComposition {
  constructor(
    private readonly desktopActions: SystemRuntimeDesktopActions = {},
    private readonly deploymentConfiguration: VelarOSDeploymentConfiguration = readVelarOSDeploymentConfiguration()
  ) {}

  /** 创建完整的主进程服务包；调用方只需要 warmup/register/dispose。 */
  public createServiceBundle(): ServiceBundle {
    const deploymentConfiguration = this.deploymentConfiguration
    // 配置和工具注册表是横向依赖，先创建，后面的运行时都会用到。
    registerProviderScriptManifests(providerScriptRegistry.listProviderManifests())
    const configStore = new ConfigStore()
    const configService = new ConfigService(configStore, {
      isProviderScriptAvailable: (provider) => providerScriptRegistry.supportsProvider(provider),
    })
    const systemNotificationService = createSystemNotificationService(configService)
    // 注意力路由内置常开；会话级粘滞/回学/回放状态收进本注册处实例（替代旧模块级全局 Map，
    // 避免多宿主同进程装配串会话），由 ProviderRequestCompiler 与 ContextRetrievalService 共享同一份。
    // 回放记录落盘给 context:replay / context:benchmark 用。
    const contextAttentionSessions = new ContextAttentionSessionRegistry({
      replayRecorderFactory: createContextAttentionReplayRecorderFactory(),
    })
    // 资源插件运行时状态先于任何 resolver 使用方注册：
    // 用户安装根参与扫描、持久化的停用集立即生效（消费方走各 resolver 的 resolve() 收口）。
    appResourceRuntime.registerExtraResourceRoots([storagePathService.getPluginResourcesDir()])
    appResourceRuntime.setDisabledPlugins(configService.getDisabledAppResourcePlugins())
    const cloudMarket = resolveCloudMarket()
    const cloudRoutingManifestUrls =
      cloudMarket === 'cn'
        ? [
            'https://8.152.209.233/velaros-desktop-routing.cn.json',
            'https://global.velaros.cn/velaros-desktop-routing.cn.json',
          ]
        : [
            'https://global.velaros.cn/velaros-desktop-routing.global.json',
            'https://8.152.209.233/velaros-desktop-routing.global.json',
          ]
    const cloudEndpointResolver = new CloudEndpointResolver({
      market: cloudMarket,
      embeddedBaseUrl: deploymentConfiguration.cloudBaseUrl,
      // 显式环境变量只用于本地/预发覆盖；生产默认走签名路由清单。
      overrideBaseUrl: process.env.VELAROS_CLOUD_URL,
      manifestUrls: cloudRoutingManifestUrls,
      routingPublicKeySpki: 'MCowBQYDK2VwAyEAvv9nJ//GTP8YW+E5A35KZ9RMN1fJigmja7wcCc3gUks=',
      minimumRevision: 2,
      manifestStore: new DesktopRoutingManifestStore(cloudMarket),
    })
    const cloudAccountStore = new CloudAccountTokenStore({
      onSecureStorageAccessRejected: (error) => {
        Log.tag('cloud-account').warn('钥匙串访问被拒绝，退出应用并在下次启动时重新申请', error)
        app.quit()
      },
    })
    let officialPluginAccess = false
    let webAgentBridgeAccess = false
    let currentCloudAccountSnapshot: Nullable<CloudAccountSnapshot> = null
    let synchronizeOfficialPluginAccess = async (_allowed: boolean): Promise<void> => undefined
    let announcePluginCatalogChange = (): void => undefined
    const cloudAccountService = new CloudAccountService(
      cloudEndpointResolver,
      deploymentConfiguration.websiteOrigin,
      httpClient,
      cloudAccountStore,
      (url) => shell.openExternal(url),
      fetch,
      () => undefined,
      cloudSessionAccess,
      () =>
        BrowserWindow.getAllWindows().some(
          (window) => !window.isDestroyed() && window.isFocused()
        ) && powerMonitor.getSystemIdleTime() < 5 * 60,
      (snapshot) => {
        currentCloudAccountSnapshot = snapshot
        officialPluginAccess = !!snapshot?.account.official || !!snapshot?.account.administrator
        webAgentBridgeAccess = snapshot?.features.webAgentBridge === true
        void synchronizeOfficialPluginAccess(officialPluginAccess).catch((error) => {
          Log.tag('official-plugins').warn('官方插件身份同步失败', error)
        })
        announcePluginCatalogChange()
      }
    )
    const desktopUpdateService = new DesktopUpdateService(cloudAccountService, autoUpdater, {
      channel: InstalledDesktopUpdateChannel,
      currentVersion: app.getVersion(),
      isPackaged: app.isPackaged,
    })
    velarCloudModelRuntime.register({
      baseURL: cloudAccountService.getManagedModelBaseUrl(),
      fetch: (input, init) => cloudAccountService.fetchManagedModel(input, init),
    })
    let synchronizeInstalledPlugin = async (_id: string): Promise<void> => undefined
    const appResourcePluginInstaller = new AppResourcePluginInstaller({
      artifactBase: () => cloudAccountService.getPluginArtifactBaseUrl(),
      fetchImpl: (input, init) => cloudAccountService.fetchPluginResource(input, init),
      onPluginInstalled: (id) => synchronizeInstalledPlugin(id),
    })
    // 提为具名依赖:bundle 与 hook gateway 的 plugin_op 适配器共用同一实例。
    const appResourcePluginService = new AppResourcePluginService({
      disabledPlugins: () => appResourceRuntime.disabledPlugins(),
      installState: (id) => appResourcePluginInstaller.installState(id),
      officialPluginAccess: () => officialPluginAccess,
      webAgentBridgeAccess: () => webAgentBridgeAccess,
    })
    const airJellyInjectorRuntime = new AirJellyInjectorRuntime({
      cloud: cloudAccountService,
      config: configService,
      onChanged: () => appResourcePluginInstaller.announceChange(),
    })
    synchronizeOfficialPluginAccess = (allowed) =>
      airJellyInjectorRuntime.setOfficialAccess(allowed)
    synchronizeInstalledPlugin = async (id) => {
      if (id === 'airjelly-injector') {
        await airJellyInjectorRuntime.synchronize()
        const airJellyProvider = 'airjelly' as ChatProviderId
        if (providerScriptRegistry.supportsProvider(airJellyProvider)) {
          configService.selectChatProviderDefault(airJellyProvider, AirJellyDefaultChatModel)
        } else {
          configService.selectChatProviderDefault('velar')
        }
        return
      }
    }
    announcePluginCatalogChange = () => appResourcePluginInstaller.announceChange()
    void airJellyInjectorRuntime.setOfficialAccess(officialPluginAccess).catch((error) => {
      Log.tag('airjelly-injector').warn('官方插件启动同步失败', error)
    })
    // 旧配置式 skill → 技能文件（marker 保证只跑一次）。
    migrateLegacyConfigSkills(skillFileStore)
    const skillMarketClient = new SkillMarketClient({ store: skillFileStore })
    const customAgentMarketClient = new CustomAgentMarketClient({ store: customAgentFileStore })
    const toolRegistry = new ToolRegistry()
    const toolBootstrap = new ToolBootstrap(toolRegistry, [new BuiltinProvider()])
    const projectMemoryLifecycle = new ProjectMemoryLifecycle(codeIntelligenceService)
    // runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    const workspaceRuntime = createWorkspaceRuntime(configStore, {
      onWorkspaceFilesChanged: (event) => {
        if (event.source === 'file-change-transaction') {
          projectMemoryLifecycle.scheduleProjectCodeGraphSync(event.rootPath)
        }
      },
    })
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore, this.desktopActions)
    const memoryRuntime = createMemoryRuntime(configStore, httpClient)
    const knowledgeRuntime = createKnowledgeRuntime(configStore, httpClient)
    const activeContextStore = new ActiveContextStore()
    const chatPayloadStore = new ChatPayloadStore()
    const chatStateStore = new ChatStateStore()
    const contextRetrievalService = new ChatContextRetrievalService(
      chatPayloadStore,
      chatStateStore,
      contextAttentionSessions
    )
    const sessionSearchService = new SessionSearchService(chatStateStore)
    const velarHookRuntime = new VelarHookRuntime()
    // 回合开始记忆自动召回：发送后按 Claim/树路径异步检索，经模型专用上下文投递点注入。
    const memoryTurnRecall = new MemoryTurnRecallCoordinator({
      recall: (query, options) => memoryRuntime.memoryDomainService.recall(query, options),
      isEnabled: () => configService.systemConfig.memory.enabled,
      isAutomaticDeepRecallEnabled: () =>
        configService.systemConfig.memory.automaticDeepRecallEnabled,
      isBrowserModeActive: (sessionId) =>
        workspaceRuntime.workspaceRootService.isBrowserModeActive(sessionId),
      getBrowserSiteUrl: (sessionId) =>
        toNullable(workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)?.url),
      getActiveProjectRoot: (sessionId) =>
        workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
    })
    // TODO[主链路-04]: 构建 Agent 执行 runtime；里面会 new AgentRunner、ExecutionService、SoloExecutionService，是模型一轮执行的核心对象池。
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      memoryRuntime,
      knowledgeRuntime,
      configService,
      toolRegistry,
      activeContextStore,
      chatPayloadStore,
      contextRetrievalService,
      chatStateStore,
      contextAttentionSessions,
      systemNotificationService
    )
    executionRuntime.contextHelper.attachSystemNotificationService(systemNotificationService)
    const webConversationToolService = new WebConversationToolService({
      contextHelper: executionRuntime.contextHelper,
      primaryAgentProfile: executionRuntime.primaryAgentProfile,
      toolRegistry,
      configService,
      memoryDomainService: memoryRuntime.memoryDomainService,
      knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
      systemDomainService: systemRuntime.systemDomainService,
      workspaceRootService: workspaceRuntime.workspaceRootService,
      workspaceDomainService: workspaceRuntime.workspaceDomainService,
      workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
      browserRuntime: executionRuntime.browserRuntime,
      dispatchSubAgent: (input, parentCtx) => {
        const selection = configService.systemConfig.auxiliaryModels.webAgentDispatch
        const chatConfig =
          selection.provider === 'chat-config'
            ? configService.chatConfig
            : resolveExecutionChatConfig(configService.chatConfig, configService.systemConfig, {
                provider: selection.provider,
                model: selection.model,
              })
        const automatic = selection.provider === 'chat-config'
        return executionRuntime.subAgentDispatcher.dispatch({
          input: {
            ...input,
            // 官网不能越过 Desktop 设置指定子 Agent 模型。Auto 清空模型覆盖并保留团队路由；
            // 显式选择时则强制使用设置里的模型。
            model: automatic ? undefined : toOptional(chatConfig.model),
            mode: 'sync',
          },
          parentCtx,
          events: ExecutionEventBus.noop(),
          config: {
            ...chatConfig,
            sessionId: parentCtx.sessionId,
            space: WorkspaceSpaceKind.Project,
            agentSurfaceId: 'chat',
            thinkingDepth: configService.systemConfig.thinkingDepth,
            teamModelMatrix: configService.systemConfig.teamModelMatrix,
          },
        })
      },
    })
    const externalAgentBridgeService = new ExternalAgentBridgeService({
      isAvailable: () => webAgentBridgeAccess && isPresent(webAgentBridgeArtifactStore.resolve()),
      authorizeAccess: async () => {
        await cloudAccountService.authorizeWebAgentBridge()
      },
      resolveExtensionRoot: () => toNullable(webAgentBridgeArtifactStore.resolve()?.extensionRoot),
      credentialStore: new ExternalAgentBridgeCredentialStore(),
      appVersion: app.getVersion(),
      appEdition: resolveApplicationEdition(app.isPackaged, InstalledDesktopUpdateChannel),
      resolveWebConversationToolCatalog: async ({ sessionId, workspaceSpace, readOnly }) =>
        webConversationToolService.resolveCatalog(sessionId, workspaceSpace, readOnly),
      executeWebConversationTool: (input) => webConversationToolService.execute(input),
      resolveProviderWorkspaceTargets: () =>
        resolveProviderWorkspaceTargets(workspaceRuntime.workspaceRootService),
      pickProviderProjectWorkspace: async () => {
        const result = await dialog.showOpenDialog({
          title: '选择项目工作区',
          properties: ['openDirectory', 'createDirectory'],
        })
        const rootPath = result.canceled ? null : toNullable(result.filePaths[0])
        return rootPath ? createProviderProjectWorkspaceTarget(rootPath) : null
      },
      bindProviderWorkspaceTarget: ({ sessionId, target }) =>
        bindProviderWorkspaceTarget(workspaceRuntime.workspaceRootService, sessionId, target),
      disposeWebConversationToolSession: (sessionId) => {
        webConversationToolService.disposeSession(sessionId)
        void workspaceRuntime.workspaceRootService.deleteSession(sessionId).catch((error) => {
          Log.tag('ExternalAgentBridge').debug('清理官网 Kernel 工作区失败', {
            error,
            sessionId,
          })
        })
      },
      disposeWebConversationTools: () => webConversationToolService.dispose(),
    })
    void externalAgentBridgeService.initialize().catch((error) => {
      Log.tag('ExternalAgentBridge').warn('网页 Agent 桥启动失败', error)
    })

    // 定时任务：SQLite 存储 + 无头 agent 执行器 + 调度服务。tick 在 MainServices.warmup 启动。
    // transcript 单文件存储在 runner（写入执行流）和 service（按运行历史保留集合清理）间共享。
    const scheduledTaskTranscriptStore = new ScheduledTaskTranscriptFileStore()
    const scheduledTaskLedgerStore = new ScheduledTaskLedgerFileStore()
    const scheduledTaskLedgerSummarizer = new ScheduledTaskModelLedgerSummarizer(configService)
    const scheduledTaskService = new ScheduledTaskService(
      new ScheduledTaskRepository(),
      new AgentScheduledTaskRunner(
        executionRuntime.soloExecutionService,
        configService,
        scheduledTaskTranscriptStore,
        {
          workspaceRootService: workspaceRuntime.workspaceRootService,
          browserRuntime: executionRuntime.browserRuntime,
          stream: scheduledTaskChatStream,
          ledgerStore: scheduledTaskLedgerStore,
          ledgerSummarizer: scheduledTaskLedgerSummarizer,
        }
      ),
      {
        transcriptStore: scheduledTaskTranscriptStore,
        ledgerStore: scheduledTaskLedgerStore,
        systemNotificationService,
      }
    )
    // scheduler 晚于 executionRuntime 构建，此处回填定时任务管理能力，
    // 让 scheduling 分类的工具能读到列表/更新/删除/立即运行。
    executionRuntime.contextHelper.attachSchedulingService(scheduledTaskService)

    // 建议任务卡：flag_task 工具的账本与采纳执行器。工具经模块级绑定拿到
    // 服务（工具定义在 registry 构建期即存在，服务此刻才可组装）。
    const flaggedTaskService = new FlaggedTaskService(
      executionRuntime.soloExecutionService,
      configService,
      {
        getActiveRootPath: (sessionId) =>
          workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
        runWithRootOverride: (sessionId, rootPath, action) =>
          workspaceRuntime.workspaceRootService.runWithRootOverride(sessionId, rootPath, action),
      }
    )
    bindFlaggedTaskService(flaggedTaskService)

    // 环境回合上下文：唯一聚合权威。各领域 owner 自产 adapter；可见 source 走
    // renderer pre-send chips / SoloLoop mid-run 双投递，模型专用 source 只走 mid-run。
    const turnContextFanIn = new ChatTurnContextFanIn()
    for (const source of workspaceRuntime.workspaceAgentSignals.createTurnContextSources()) {
      turnContextFanIn.register(source)
    }
    turnContextFanIn.register(executionRuntime.backgroundJobManager.createTurnContextSource())
    turnContextFanIn.register(executionRuntime.browserRuntime.createUserActivityTurnContextSource())
    turnContextFanIn.register(
      createProjectRootsSource({
        hasActiveProjectRoot: (sessionId) =>
          workspaceRuntime.workspaceRootService.hasActiveProjectRoot(sessionId),
        listRoots: (sessionId) => workspaceRuntime.workspaceRootService.listRoots(sessionId),
      })
    )
    turnContextFanIn.register(
      createBrowserCurrentPageSource({
        isBrowserModeActive: (sessionId) =>
          workspaceRuntime.workspaceRootService.isBrowserModeActive(sessionId),
        getSnapshot: (sessionId) =>
          executionRuntime.browserRuntime.getTurnContextSnapshot(sessionId),
      })
    )
    turnContextFanIn.register(memoryTurnRecall.createTurnContextSource())
    // 可见 delta 写入 → 按会话防抖广播；模型专用 source 不触发 renderer 通知。
    const turnContextChangedTimers = new TimerScope({ name: 'TurnContextChangedBroadcast' })
    const turnContextChangedPendingSessions = new Set<string>()
    onTurnContextAppend((sessionId) => {
      if (turnContextChangedPendingSessions.has(sessionId)) return
      turnContextChangedPendingSessions.add(sessionId)
      turnContextChangedTimers.after(
        300,
        () => {
          turnContextChangedPendingSessions.delete(sessionId)
          for (const window of BrowserWindow.getAllWindows()) {
            if (window.isDestroyed()) continue
            typedIpc.renderer.send(window.webContents, IpcChannel.Chat_TurnContextChanged, {
              sessionId,
            })
          }
        },
        { label: sessionId, unref: true }
      )
    })

    const memoryEvidenceBridge = new MemoryEvidenceBridge(memoryRuntime.memoryDomainService, {
      isEnabled: () => configService.systemConfig.memory.enabled,
      isGrowthEnabled: () => configService.systemConfig.memory.backgroundGrowthEnabled,
      isChatCaptureEnabled: () => configService.systemConfig.memory.capture.chat,
      isWorkspaceCaptureEnabled: () => configService.systemConfig.memory.capture.workspace,
      isComputerUseCaptureEnabled: () => configService.systemConfig.memory.capture.computerUse,
      isExecutionCaptureEnabled: () => configService.systemConfig.memory.capture.execution,
      getBrowserSiteUrl: (sessionId) =>
        toNullable(workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)?.url),
      getActiveProjectRoot: (sessionId) =>
        workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
    })
    const chatExecutionCoordinator = new ChatExecutionCoordinator(
      executionRuntime.soloExecutionService,
      new PureChatExecutionService(executionRuntime.executionService, configService),
      new ChatMessageHelper(),
      new AgentPermissionPolicy(),
      configService,
      undefined,
      workspaceRuntime.workspaceRootService,
      velarHookRuntime,
      turnContextFanIn,
      memoryEvidenceBridge
    )
    const chatService = new ChatService(
      executionRuntime.executionService,
      chatExecutionCoordinator,
      chatPayloadStore,
      chatStateStore,
      activeContextStore,
      contextRetrievalService,
      sessionSearchService,
      configService,
      {
        backgroundJobManager: executionRuntime.backgroundJobManager,
        velarHookRuntime,
        turnContextFanIn,
        memoryTurnRecall,
        memoryEvidenceBridge,
        memorySuggestionSource: memoryRuntime.memoryDomainService,
      }
    )
    const velarHookGuideRelay = new VelarHookGuideRelay()
    const velarHookCommandGateway = createVelarHookCommandGateway(
      velarHookRuntime,
      chatService,
      scheduledTaskService,
      {
        appResourcePluginService,
        appResourcePluginInstaller,
        configService,
        guideRelay: velarHookGuideRelay,
        // 控制面新 op 家族（导航/配置/引导气泡）内测门控：official/administrator。
        controlPlaneAccess: () => officialPluginAccess,
      },
      this.desktopActions
    )
    const velarHookHttpServer = new VelarHookHttpServer({
      runtime: velarHookRuntime,
      gateway: velarHookCommandGateway,
      host: '127.0.0.1',
      port: resolveVelarHookHttpPort(),
      token: resolveVelarHookToken(),
      resolveSessionId: (rawSessionId) => chatService.resolveHookMemberSessionId(rawSessionId),
      endpointStore: new VelarHookEndpointStore(resolveVelarHookEndpointFilePath()),
    })

    // 桌宠管家：pet_* 工具经模块级绑定直调命令网关（先例 flag_task）；
    // 聊天走 Pet_Chat IPC，headless 执行，回复推回宠物窗，不产生正式会话。
    bindPetButlerControl((command) => velarHookCommandGateway.execute(command))
    const petButlerService = new PetButlerService(
      executionRuntime.soloExecutionService,
      configService,
      memoryRuntime.memoryDomainService,
      {
        sendReply: (event) => this.desktopActions.sendPetChatReply?.(event),
        isMemoryEnabled: () => configService.systemConfig.memory.enabled,
        ownerDisplayName: () => currentCloudAccountSnapshot?.account.displayName ?? '',
      }
    )
    petButlerService.registerIpcHandlers()
    const petProactiveCompanionService = new PetProactiveCompanionService({
      memoryDomain: memoryRuntime.memoryDomainService,
      scheduledTasks: scheduledTaskService,
      stateStore: new PetProactiveStateStore(storagePathService.getPetProactiveStatePath()),
      getConfig: () => configService.systemConfig.proactiveCompanion,
      isMemoryEnabled: () => configService.systemConfig.memory.enabled,
      isPetEnabled: () => this.desktopActions.isPetWindowEnabled?.() === true,
      isBusy: () => petButlerService.isBusy,
      deliver: async (message, speak) => {
        await this.desktopActions.openPetWindow?.({
          greeting: message,
          greetingAutoDismissMs: 12_000,
          wakeBeforeGreeting: true,
          speakGreeting: speak,
        })
      },
    })
    petProactiveCompanionService.start()

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      cloudAccountService,
      desktopUpdateService,
      configService,
      // TODO[主链路-05]: ChatService 是 chat:send 进入业务层后的门面；它会把请求交给 ChatExecutionCoordinator 进入统一执行路径。
      chatService,
      externalAgentBridgeService,
      velarHookRuntime,
      velarHookCommandGateway,
      velarHookHttpServer,
      velarHookGuideRelay,
      systemService: new SystemService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        executionRuntime.browserRuntime,
        configService,
        workspaceRuntime.workspaceCollaborationCoordinator,
        velarHookRuntime
      ),
      workbenchService: new WorkbenchService(
        workspaceRuntime.workspaceAgentSignals,
        projectMemoryLifecycle,
        configService,
        workspaceRuntime.workspaceCollaborationCoordinator
      ),
      knowledgeService: new KnowledgeService(knowledgeRuntime.knowledgeDomainService),
      memoryService: new MemoryService(memoryRuntime.memoryDomainService, {
        isAutoMemoryEnabled: () => configService.systemConfig.memory.enabled,
        isBackgroundGrowthEnabled: () => configService.systemConfig.memory.backgroundGrowthEnabled,
        allowBatteryGrowth: () => configService.systemConfig.memory.allowBatteryGrowth,
      }),
      modelService: new ModelService({ websiteOrigin: deploymentConfiguration.websiteOrigin }),
      realtimeAudioService: new RealtimeAudioService(
        configService,
        new RealtimeAudioCredentialStore(),
        {
          velarClient: cloudAccountService,
          companionContextProvider: () =>
            buildPetSoulContext({
              memoryDomain: memoryRuntime.memoryDomainService,
              memoryEnabled: configService.systemConfig.memory.enabled,
              ownerDisplayName: currentCloudAccountSnapshot?.account.displayName,
            }),
        }
      ),
      petProactiveCompanionService,
      scheduledTaskService,
      flaggedTaskService,
      toolService: new ToolService(toolBootstrap, toolRegistry, configService),
      skillFileStore,
      customAgentFileStore,
      customAgentMarketClient,
      skillMarketClient,
      appResourcePluginInstaller,
      appResourcePluginService,
      whisperTranscriptionService: new WhisperTranscriptionService(),
      // ExecutionService 暴露给 bundle 只是为了在 disposeAsync 时 flush 节流写盘，
      // IPC 链路仍然走 chatService -> ChatExecutionCoordinator -> SoloExecutionService。
      executionService: executionRuntime.executionService,
      executionRuntime: {
        browserRuntime: executionRuntime.browserRuntime,
        dispose: executionRuntime.dispose,
      },
    }
  }
}

const HookWorkbenchBridgeReadyTimeoutMs = 15_000

/** plugin_op 适配器依赖:与 System_* IPC 同源实例,保证 headless 与 UI 状态不分叉。 */
interface VelarHookPluginOpDependencies {
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  /** 动态引导气泡应答中继（guide_op）。 */
  guideRelay: VelarHookGuideRelay
  /** 控制面 op（navigate_page/config_op/guide_op）的内测门控判定。 */
  controlPlaneAccess: () => boolean
}

function createVelarHookCommandGateway(
  velarHookRuntime: VelarHookRuntime,
  chatService: ChatService,
  scheduledTaskService: ScheduledTaskService,
  pluginOpDependencies: VelarHookPluginOpDependencies,
  desktopActions: SystemRuntimeDesktopActions = {}
): VelarHookCommandGateway {
  const {
    appResourcePluginService,
    appResourcePluginInstaller,
    configService,
    guideRelay,
    controlPlaneAccess,
  } = pluginOpDependencies
  /** 控制面 op 内测门（official/administrator）；未达标直接判失败，不泄漏能力面。 */
  const assertControlPlaneAccess = (): void => {
    if (!controlPlaneAccess()) {
      throw new AppError(
        'VALIDATION',
        'FEATURE_GATED: control-plane ops require an official/administrator account.'
      )
    }
  }
  /** 主窗口页面 id → hash 路径（settings 走 buildMainSettingsWindowRoute 深链）。 */
  const navigatePagePathById: Record<string, string> = {
    chat: '/chat',
    workbench: '/workbench',
    tasks: '/tasks',
    archive: '/archive',
    profile: '/account/profile',
    'token-usage': '/account/token-usage',
    settings: '/settings',
  }
  /**
   * hook 目标窗口解析+聚焦（所有可见性操作的共同前置）。
   * 界面反馈硬要求：不论 send/focus/screenshot，都要把用户视线带到实际操作的会话上。
   * - workbench 会话：路由到该项目根的 standalone 窗口（无则打开，window-first）；
   * - chat 会话：主窗口。
   * 随后 restore/show/focus，可选等 renderer hook 桥就绪（发消息前必须等，避免丢事件）。
   */
  const resolveAndFocusHookWindow = async (
    sessionId: string,
    options: { waitBridgeReady?: boolean; assertCurrent?: () => void } = {}
  ): Promise<{
    window: BrowserWindow
    surface: 'chat' | 'workbench'
    projectRoot: Nullable<string>
  }> => {
    const { surface, projectRoot } = await chatService.resolveHookSessionSurface(sessionId)
    options.assertCurrent?.()
    const openWindowForRoot = desktopActions.openWorkbenchWindowForRoot

    options.assertCurrent?.()
    const window =
      surface === 'workbench' && projectRoot
        ? (desktopActions.findWorkbenchWindowByRootPath?.(projectRoot) ??
          (openWindowForRoot
            ? await openWindowForRoot({ projectRootPath: projectRoot })
            : getVelarHookTargetWindow(projectRoot)))
        : getVelarHookTargetWindow()
    options.assertCurrent?.()
    if (!window) {
      throw new AppError('VALIDATION', 'No Velar window is available for the hook session.')
    }

    if (options.waitBridgeReady) {
      const ready = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      options.assertCurrent?.()
      if (!ready) {
        throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
      }
    }

    options.assertCurrent?.()
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    window.focus()
    // 界面反馈硬要求的另一半:窗口前置只是 OS 级,聊天界面还要真的切到目标会话。
    // chat 面通知 renderer 把目标会话选中(等价侧边栏点击;成员/folder id 由 renderer 解析,
    // 不存在的目标由 renderer 静默忽略——send 新建路径会自己激活)。缺这一步时 focus/send
    // 对已存在会话只聚焦窗口、界面永远停在原成员(真机踩坑)。workbench 面窗口本身即目标。
    if (surface === 'chat') {
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookFocusSession, { sessionId })
    }
    return { window, surface, projectRoot }
  }

  return new VelarHookCommandGateway(velarHookRuntime, {
    sendTask: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      // 窗口先行推广到 send（不只 start）：每次 hook 发消息都把对应窗口带到前台并聚焦，
      // 用户能看到每一步操作，而不只是首次。事件发给聚焦后的正确窗口（workbench 会话进项目窗）。
      const { window, surface, projectRoot } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })

      // 图片输入透传:只留合法项(有 base64 数据 + image/ 媒体类型),上限 4 张防滥用。
      const imageAttachments = (command.imageAttachments ?? [])
        .filter((item) => !!item?.data?.trim() && item.mediaType?.startsWith('image/'))
        .slice(0, 4)

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId,
        workspaceRoot:
          toOptional(normalizeHookText(command.workspaceRoot)) ?? toOptional(projectRoot),
        workbenchProjectRoot: surface === 'workbench' ? toOptional(projectRoot) : undefined,
        folderId: toOptional(normalizeHookText(command.folderId)),
        browserSiteUrl: toOptional(normalizeHookText(command.browserSiteUrl)),
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
        imageAttachments: isEmpty(imageAttachments) ? undefined : imageAttachments,
      })
      return {
        accepted: true,
        sessionId,
        surface,
        windowFocused: true,
      }
    },
    startWorkbenchSession: async (command, authorization) => {
      const projectRoot = command.projectRoot.trim()
      const sessionId = command.sessionId?.trim()
      if (!sessionId) {
        throw new AppError(
          'VALIDATION',
          'No generated session is available for hook start_workbench_session.'
        )
      }

      // 硬要求：hook 的 workbench 任务不允许后台隐形。窗口先行——找到/打开该项目根的
      // standalone Workbench 窗口（新开时项目会注册进项目工作区），任务事件发给项目窗口，
      // 会话与流式直接落在用户可见的工作台里。
      const openWindowForRoot = desktopActions.openWorkbenchWindowForRoot
      authorization.assertCurrent()
      const window =
        desktopActions.findWorkbenchWindowByRootPath?.(projectRoot) ??
        (openWindowForRoot
          ? await openWindowForRoot({ projectRootPath: projectRoot })
          : getVelarHookTargetWindow(projectRoot))
      authorization.assertCurrent()
      if (!window) {
        throw new AppError(
          'VALIDATION',
          'No Velar window is available for hook start_workbench_session.'
        )
      }

      // 新开窗口的 renderer 需要完成水合并挂上 hook 桥订阅，事件才不会被丢弃。
      const bridgeReady = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      authorization.assertCurrent()
      if (!bridgeReady) {
        throw new AppError(
          'TIMEOUT',
          'Workbench window renderer did not become hook-ready in time.'
        )
      }

      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()

      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookSendTask, {
        sessionId,
        workspaceRoot: projectRoot,
        workbenchProjectRoot: projectRoot,
        messageId: command.id?.trim() || `hook:${randomUUID()}`,
        message: command.message.trim(),
        timestamp: Date.now(),
        config: toOptional(command.config),
      })
      return {
        accepted: true,
        sessionId,
        projectRoot,
        surface: 'workbench',
        windowOpened: true,
      }
    },
    abortSession: async (command) => {
      chatService.handleAbort(getVelarHookTargetWindow(), {
        sessionId: command.sessionId.trim(),
      })
      return {
        requested: true,
      }
    },
    provideGuidance: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const messageId = command.id?.trim() || `hook-guidance:${randomUUID()}`
      const timestamp = Date.now()
      // 先完成可能跨异步边界的窗口解析，再把引导送入内核；这样送入内核到 renderer
      // 可见广播之间没有 await，注销无法把一条半完成的旧 Hook 引导留在内部队列。
      const { window: guidanceWindow } = await resolveAndFocusHookWindow(sessionId, {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      await chatService.handleProvideGuidance(
        {
          sessionId,
          message: {
            messageId,
            timestamp,
            role: 'user',
            textBlocks: [command.message.trim()],
            toolCalls: [],
          },
        },
        authorization
      )
      authorization.assertCurrent()
      typedIpc.renderer.send(guidanceWindow.webContents, IpcChannel.Chat_HookProvideGuidance, {
        sessionId,
        messageId,
        message: command.message.trim(),
        timestamp,
      })
      return {
        delivered: true,
      }
    },
    provideInput: async (command, authorization) => {
      // 应答显式的 awaiting-input 等待点（等价前端输入框回答 agent 追问）。
      // 先聚焦让用户看到答案落入哪个会话，再把答案送进内核放行执行。
      await resolveAndFocusHookWindow(command.sessionId.trim(), {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      await chatService.handleProvideInput({
        sessionId: command.sessionId.trim(),
        answer: command.answer.trim(),
      })
      return { delivered: true }
    },
    focusSession: async (command, authorization) => {
      // 纯界面导航：把会话所在窗口带到前台并聚焦，不发消息、不改运行态。
      // 等 hook 桥就绪再发选中事件,否则冷启动窗口会静默丢事件(focus 报成功但界面没切)。
      const { surface, projectRoot } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      return { focused: true, surface, projectRoot: toOptional(projectRoot) }
    },
    captureWindow: async (command, authorization) => {
      // 截取会话所在窗口画面存 PNG，返回路径——外部驱动据此自证界面反馈。
      const { window } = await resolveAndFocusHookWindow(command.sessionId.trim(), {
        assertCurrent: () => authorization.assertCurrent(),
      })
      const image = await window.webContents.capturePage()
      authorization.assertCurrent()
      const outputDir = normalizeHookText(command.outputDir) ?? tmpdir()
      authorization.assertCurrent()
      const filePath = await writeWindowCaptureArtifact({
        outputDir,
        sessionId: command.sessionId,
        png: image.toPNG(),
      })
      authorization.assertCurrent()
      const size = image.getSize()
      return { captured: true, filePath, width: size.width, height: size.height }
    },
    showBrowserPreview: async (command, authorization) => {
      const showBrowserPreviewWindow = desktopActions.showCrewBrowserPreviewWindow
      if (!showBrowserPreviewWindow) {
        throw new AppError('VALIDATION', 'Browser picture-in-picture window is unavailable.')
      }

      const sessionId = command.sessionId.trim()
      const instanceId = command.instanceId.trim()
      const { window: ownerWindow } = await resolveAndFocusHookWindow(sessionId, {
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      const windowState = await showBrowserPreviewWindow({
        target: {
          parentCrewSessionId: sessionId,
          instanceId,
          title: normalizeHookText(command.title) ?? `Browser ${instanceId}`,
          locale: command.locale === 'en-US' ? 'en-US' : 'zh-CN',
        },
        ownerWindow,
      })
      authorization.assertCurrent()
      return { opened: true, ...windowState }
    },
    getStatus: async (command) => ({
      snapshot: velarHookRuntime.listEvents({
        sessionId: command.sessionId.trim(),
        limit: 50,
      }),
    }),
    getTranscript: async (command) =>
      chatService.handleLoadSessionTranscript({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
      }),
    getDebug: async (command) =>
      chatService.handleLoadSessionDebug({
        sessionId: command.sessionId.trim(),
        limit: command.limit,
        full: command.full,
      }),
    resolveConfirmation: async (command, authorization) => {
      // 复用前端「批准/拒绝」确认卡的同一条后端路径，让 hook 能 headless 放行工具确认流。
      // cardResults 等价前端点卡片动作按钮:proposal_review/scheduled-task 等「读卡结果
      // 决定语义」的工具,只有 approved 布尔会被判成退回(actionKind 缺失)。
      const allowedActionKinds = new Set([
        'acknowledge',
        'reject',
        'submit_input',
        'submit_form',
        'enable_prompt_features',
      ])
      const userActionCardResults = (command.cardResults ?? [])
        .filter((entry) => allowedActionKinds.has(entry.actionKind))
        .map((entry) => ({
          cardId: entry.cardId,
          actionKind: entry.actionKind as UserActionCardResult['actionKind'],
          approved: entry.approved,
          message: toOptional(normalizeHookText(entry.message)),
          values: entry.values,
        }))
      const sessionId = command.sessionId.trim()
      // 先让 renderer 重进 streaming 态,再放行 resume:UI 点按钮会自己 re-prime,hook 批准
      // 绕过 renderer,不补则批准后的恢复流被当迟到输入丢弃、不落 state store（见桥注释）。
      // 仅批准需要(拒绝会终止/非终止跳过,不产生后续恢复流)。fire-and-forget:re-prime 在
      // 恢复流的模型输出之前(有模型延迟)几乎必然先落地;waitBridgeReady 保事件不早于订阅。
      if (command.approved) {
        const { window } = await resolveAndFocusHookWindow(sessionId, {
          waitBridgeReady: true,
          assertCurrent: () => authorization.assertCurrent(),
        })
        authorization.assertCurrent()
        typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookResolveConfirmation, {
          sessionId,
        })
      }
      authorization.assertCurrent()
      await chatService.handleResolveConfirmation({
        sessionId,
        approved: command.approved,
        rejectionMessage: toOptional(normalizeHookText(command.rejectionMessage)),
        userActionCardResults: userActionCardResults.length ? userActionCardResults : undefined,
      })
      return {
        resolved: true,
        approved: command.approved,
        cardResultCount: userActionCardResults.length,
      }
    },
    getRuntimeStatus: async (command) => {
      // KernelRuntimeStatus 是定型接口(无 index 签名),包成 Record 满足 adapter 返回类型。
      const status = await chatService.handleRuntimeStatus({
        sessionId: command.sessionId.trim(),
      })
      return { ...status }
    },
    waitForIdle: async (command, authorization) => {
      const status = await chatService.handleWaitForRuntimeIdle(
        {
          sessionId: command.sessionId.trim(),
          timeoutMs: command.timeoutMs,
        },
        authorization
      )
      return { ...status }
    },
    listSessions: async (command) =>
      chatService.handleListHookSessions({
        surface: command.surface,
        projectRoot: command.projectRoot,
      }),
    createScheduledTask: async (command) => {
      // 直通 ScheduledTaskService(与提案卡点确认走的 renderer IPC 同一服务):
      // 自驱测试/无人值守需要任务夹具,提案卡是 notice 无法 headless 点击。
      const task = scheduledTaskService.createTask({
        name: command.name.trim(),
        prompt: command.prompt.trim(),
        schedule: command.schedule,
        space: resolveWorkspaceSpaceKind(
          command.space,
          WorkspaceSpaceKind.System,
          'hook.create_scheduled_task.space'
        ),
        workspaceRoot: toOptional(normalizeHookText(command.workspaceRoot)),
        browserUrl: toNullable(normalizeHookText(command.browserUrl)),
        provider: toNullable(command.config?.provider),
        model: toNullable(normalizeHookText(command.config?.model)),
        reasoningLevel: toNullable(command.config?.reasoningLevel),
        promptFeatures: command.config?.promptFeatures,
        goalMode: command.config?.goalMode,
        enabled: command.enabled ?? true,
      })
      return { created: true, taskId: task.id, name: task.name }
    },
    compactSession: async (command, authorization) => {
      // 压缩看门/contextViewStore 记账都在 renderer——把驱动事件发给目标窗口，
      // 测试驱动:由 renderer 走 compactSessionContext(sessionId) 内部压缩循环(手动压缩功能已移除)。
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookCompactSession, { sessionId })
      return { dispatched: true, sessionId }
    },
    armHandoff: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookArmHandoff, { sessionId })
      return { dispatched: true, sessionId }
    },
    resolveHandoff: async (command, authorization) => {
      const sessionId = command.sessionId.trim()
      const { window } = await resolveAndFocusHookWindow(sessionId, {
        waitBridgeReady: true,
        assertCurrent: () => authorization.assertCurrent(),
      })
      authorization.assertCurrent()
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookResolveHandoff, {
        sessionId,
        approved: command.approved,
      })
      return { dispatched: true, sessionId, approved: command.approved }
    },
    pluginOp: async (command) => {
      // headless 插件市场运维:list 直读目录;install 后台起安装(状态轮询 list 观察,
      // 与 renderer IPC 同语义);set_enabled 完整镜像 System_SetAppResourcePluginEnabled
      // 的副作用链(config 落盘→runtime 停用集→广播全窗口),UI 与 headless 状态不分叉。
      if (command.op === 'list') return { catalog: appResourcePluginService.listCatalog() }
      const pluginId = command.pluginId?.trim()
      if (!isAppResourcePluginId(pluginId)) {
        throw new AppError('VALIDATION', `未知资源插件：${String(command.pluginId)}`)
      }
      if (command.op === 'install') {
        void appResourcePluginInstaller.install(pluginId)
        return { installStarted: true, pluginId, catalog: appResourcePluginService.listCatalog() }
      }
      const disabled = configService.setAppResourcePluginEnabled(pluginId, command.enabled === true)
      appResourceRuntime.setDisabledPlugins(disabled)
      void appResourcePluginInstaller.synchronizeRuntime(pluginId)
      const catalog = appResourcePluginService.listCatalog()
      for (const window of BrowserWindow.getAllWindows()) {
        if (window.isDestroyed() || window.webContents.isDestroyed()) continue
        typedIpc.renderer.send(
          window.webContents,
          IpcChannel.System_AppResourcePluginsChanged,
          catalog
        )
      }
      return { pluginId, enabled: command.enabled === true, catalog }
    },
    navigatePage: async (command, authorization) => {
      // AI 操控基础动作：把主窗口导航到指定页面（settings 支持 tab/focus 深链）。
      assertControlPlaneAccess()
      const focusMainWindowAtPagePath = desktopActions.focusMainWindowAtPagePath
      if (!focusMainWindowAtPagePath) {
        throw new AppError('VALIDATION', 'Main window navigation is unavailable.')
      }

      const route =
        command.page === 'settings'
          ? buildMainSettingsWindowRoute({
              tab: toOptional(normalizeHookText(command.settingsTab)),
              focus: toOptional(normalizeHookText(command.settingsFocus)),
              request: Date.now(),
            })
          : navigatePagePathById[command.page]
      await focusMainWindowAtPagePath(route)
      authorization.assertCurrent()
      return { navigated: true, page: command.page, route }
    },
    configOp: async (command, authorization) => {
      // AI 操控基础动作：读/改配置。patch 是顶层浅合并 read-merge-write，
      // 写入走 ConfigService 既有 normalizer（含 provider-script 可用性收敛）兜底。
      assertControlPlaneAccess()
      if (command.key === 'chat') {
        if (command.op === 'patch') {
          configService.chatConfig = { ...configService.chatConfig, ...command.patch }
          authorization.assertCurrent()
        }
        return { key: 'chat', patched: command.op === 'patch', config: configService.chatConfig }
      }

      if (command.op === 'patch') {
        configService.systemConfig = { ...configService.systemConfig, ...command.patch }
        authorization.assertCurrent()
      }
      return { key: 'system', patched: command.op === 'patch', config: configService.systemConfig }
    },
    guideOp: async (command, authorization) => {
      // 动态引导气泡：show 推送到主窗口（窗口先行聚焦），wait_result 挂起等用户应答，hide 清场。
      assertControlPlaneAccess()
      if (command.op === 'wait_result') {
        const result = await guideRelay.waitForResult(
          toOptional(normalizeHookText(command.bubbleId)) ?? null,
          command.timeoutMs
        )
        authorization.assertCurrent()
        return { waited: true, resolved: !!result, result: result ?? null }
      }

      const window = getVelarHookTargetWindow()
      if (!window) {
        throw new AppError('VALIDATION', 'No Velar main window is available for guide commands.')
      }

      if (command.op === 'hide') {
        guideRelay.clear()
        typedIpc.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
          kind: 'hide',
        })
        return { dispatched: true }
      }

      const ready = await velarHookBridgeReady.waitFor(
        window.webContents,
        HookWorkbenchBridgeReadyTimeoutMs
      )
      authorization.assertCurrent()
      if (!ready) {
        throw new AppError('TIMEOUT', 'Window renderer did not become hook-ready in time.')
      }

      const bubbleId = `guide-${randomUUID()}`
      guideRelay.register(bubbleId)
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
      typedIpc.renderer.send(window.webContents, IpcChannel.Onboarding_GuideCommand, {
        kind: 'show',
        bubbleId,
        bubble: command.bubble!,
      })
      return { dispatched: true, bubbleId }
    },
    petOp: async (command, authorization) => {
      // 桌面宠物召唤/收回/模拟语音：与设置页和实时语音窗口复用同一 WindowManager 链路。
      assertControlPlaneAccess()
      if (command.op === 'close') {
        desktopActions.closePetWindow?.()
        return { closed: true }
      }
      const openPetWindow = desktopActions.openPetWindow
      if (!openPetWindow) {
        throw new AppError('VALIDATION', 'Pet window is unavailable in this runtime.')
      }
      await openPetWindow({
        locale: toOptional(normalizeHookText(command.locale)),
        startRealtimeOnboarding: command.op === 'open' && command.onboarding === true,
      })
      authorization.assertCurrent()
      if (command.op === 'say') {
        const sendPetChatReply = desktopActions.sendPetChatReply
        if (!sendPetChatReply) {
          throw new AppError('VALIDATION', 'Pet realtime debug input is unavailable.')
        }
        const message = command.message!.trim()
        const repeat = command.repeat !== false
        sendPetChatReply({ kind: 'debug-realtime-input', text: message, repeat })
        return { delivered: true, repeated: repeat }
      }
      return { opened: true, realtimeOnboardingStarted: command.onboarding === true }
    },
    bridgePing: async (command, authorization) => {
      // 无副作用活性探测:向主窗口 renderer 桥发 ping(nonce),等 pong 往返。
      // 不建会话、不发消息、不聚焦窗口——取代 agent-lab 旧的「回一个字:好」send 探针
      // (那会在用户侧边栏留下探活会话垃圾)。ready 锁存抓不到 HMR 假死,往返才算数。
      const window = getVelarHookTargetWindow()
      if (!window) return { alive: false, reason: 'no_window' }

      const nonce = `bridge-ping-${randomUUID()}`
      const timeoutMs = Math.min(Math.max(command.timeoutMs ?? 5_000, 500), 30_000)
      const startedAt = Date.now()
      // 先登记 waiter 再发事件,避免 pong 抢在登记前到达。
      const pongPromise = velarHookBridgePing.waitForPong(nonce, timeoutMs)
      typedIpc.renderer.send(window.webContents, IpcChannel.Chat_HookBridgePing, { nonce })
      const alive = await pongPromise
      authorization.assertCurrent()
      return {
        alive,
        roundTripMs: alive ? Date.now() - startedAt : null,
        timeoutMs,
      }
    },
    resolveSessionId: async (rawSessionId) => chatService.resolveHookMemberSessionId(rawSessionId),
  })
}

function isStandaloneWorkbenchWindow(window: BrowserWindow): boolean {
  const rendererUrlText = window.webContents.getURL()
  if (!URL.canParse(rendererUrlText)) return false
  const routeText = new URL(rendererUrlText).hash.slice(1)
  if (!URL.canParse(routeText, 'http://velaros.local')) return false
  const route = new URL(routeText, 'http://velaros.local')
  return route.pathname === '/workbench' && route.searchParams.get('standalone') === '1'
}

function isBrowserPreviewWindow(window: BrowserWindow): boolean {
  const rendererUrlText = window.webContents.getURL()
  if (!URL.canParse(rendererUrlText)) return false
  const routeText = new URL(rendererUrlText).hash.slice(1)
  if (!URL.canParse(routeText, 'http://velaros.local')) return false
  return new URL(routeText, 'http://velaros.local').pathname === '/browser-preview'
}

/** 桌面宠物/轻窗/本地历史等工具窗：不挂 MainApp，没有聊天 hook 桥，不能当会话窗口。 */
const AuxiliaryUtilityWindowRoutes = new Set(['/pet', '/light', '/file-history'])

function isAuxiliaryUtilityWindow(window: BrowserWindow): boolean {
  const rendererUrlText = window.webContents.getURL()
  if (!URL.canParse(rendererUrlText)) return false
  const routeText = new URL(rendererUrlText).hash.slice(1)
  if (!URL.canParse(routeText, 'http://velaros.local')) return false
  return AuxiliaryUtilityWindowRoutes.has(new URL(routeText, 'http://velaros.local').pathname)
}

function getVelarHookTargetWindow(projectRoot?: string): Nullable<BrowserWindow> {
  const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
  const normalizedProjectRoot = projectRoot?.trim()
  // 无 projectRoot（chat 会话）：优先主窗口（承载 chat + 全部 folder），
  // 别落到恰好排在前面的 standalone 工作台/画中画/宠物等工具窗：它们要么 ChatProvider
  // 被项目 scope 隔离，要么根本不挂 MainApp，都没有主聊天 hook bridge。
  if (!normalizedProjectRoot)
    return toNullable(
      windows.find(
        (window) =>
          !isStandaloneWorkbenchWindow(window) &&
          !isBrowserPreviewWindow(window) &&
          !isAuxiliaryUtilityWindow(window)
      ) ?? windows[0]
    )

  const matchingWorkbenchWindow = windows.find((window) => {
    const rendererUrlText = window.webContents.getURL()
    if (!URL.canParse(rendererUrlText)) return false

    const rendererUrl = new URL(rendererUrlText)
    const routeText = rendererUrl.hash.slice(1)
    if (!URL.canParse(routeText, 'http://velaros.local')) return false

    const route = new URL(routeText, 'http://velaros.local')
    return (
      route.pathname === '/workbench' &&
      route.searchParams.get('projectRootPath')?.trim() === normalizedProjectRoot
    )
  })
  if (matchingWorkbenchWindow) return matchingWorkbenchWindow

  return toNullable(
    windows.find((window) => window.webContents.getURL().includes('#/workbench')) ??
      BrowserWindow.getFocusedWindow() ??
      windows[0]
  )
}

function createSystemNotificationService(configService: ConfigService): SystemNotificationService {
  return new SystemNotificationService(configService, {
    isAppFocused: () =>
      BrowserWindow.getAllWindows().some((window) => !window.isDestroyed() && window.isFocused()),
    isNotificationSupported: () => Notification.isSupported(),
    getPermissionStatus: () =>
      configService.systemConfig.advancedRuntime.systemNotificationsPermissionStatus,
    focusMainWindow: () => {
      const window = getVelarHookTargetWindow()
      if (!window) return
      if (window.isMinimized()) window.restore()
      if (!window.isVisible()) window.show()
      window.focus()
    },
    createNotification: ({ title, body, onClick }) => {
      const notification = new Notification({
        title,
        body,
      })
      if (onClick) notification.once('click', onClick)
      return {
        show: () => notification.show(),
      }
    },
  })
}

function normalizeHookText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function resolveVelarHookToken(): string {
  return normalizeHookText(process.env['VELAR_HOOKS_TOKEN']) ?? randomUUID()
}

function resolveVelarHookHttpPort(): number {
  const value = Number(process.env['VELAR_HOOKS_PORT'] ?? '48741')
  return Number.isInteger(value) && value >= 0 && value <= 65_535 ? value : 48741
}

export function resolveVelarHookEndpointFilePath(): string {
  return (
    normalizeHookText(process.env['VELAR_HOOKS_ENDPOINT_FILE']) ??
    join(tmpdir(), 'velaros-hooks-endpoint.json')
  )
}

export type { KnowledgeRuntime, MemoryRuntime, ServiceBundle, SystemRuntime, WorkspaceRuntime }
export { MainComposition }
