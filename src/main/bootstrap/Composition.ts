// 域：Desktop 主进程**装配根**（谁在什么时候被造出来、按什么顺序接线）。
//
// **为什么需要这份导览**：本文件里的顺序不是风格，是硬约束——四处「谁必须早于谁」一旦调换
// 就是静默失效（不报错、不崩溃，只是某条链从此不工作）。新增装配时先读这四条。
//
// ## 四条顺序约束（改了会破什么）
//  1. **hook 派发器早于执行栈**：`agentModRuntime.hooks` 必须在 `createExecutionRuntime` 之前
//     就位——ContextBuilder 与 loop 在构造期就把它捕获；晚到 = mod 的上下文/会话钩子静默失效。
//  2. **mod 注册表在 Composition 期，不在 kernel host start 期**：`KernelModuleHost` 的服务只在
//     `start()` 的 activate 里注册，而 start 在 warmup、晚于记忆适配器装配。把后端注册表挂到
//     host 上 = 永远解析不到任何后端（曾实际踩到，见 memory 分层装配判决）。
//  3. **能力模块 `registerModule` 全部早于 `start()`**：host 只从 registered 态启动；start 之后
//     注册的模块这一生都不会被 activate。
//  4. **`bindSinks` 早于首次装载**：投影落点未绑定时装载 = 贡献算出来了但无人接收。
//
// ## 组织
//  - 前段：存储/配置/系统服务等无依赖单件；
//  - 中段：执行栈（工具注册表 → 执行运行时 → agent 能力 runtime）；
//  - 后段：进程内 Kernel（能力模块注册 → mod 服务 → IPC 面）。
//  - **进程内装栈**（kernel-contract §15：完整宿主不经 client 子路径、不拉 daemon）。
import { createWorkspaceRuntime } from '@main/host/composition/createWorkspaceRuntime'
import { assembleFlaggedTasksMod } from '@mods/flagged-tasks/main'
import { MemoryModId } from '@mods/memory/identity'
import { createMemoryRuntime, SessionMemoryCaptureStore } from '@mods/memory/main'
import { ProjectModId } from '@mods/project/identity'
import { ProjectCodeIndexLifecycle } from '@mods/project/main/code/indexing/ProjectCodeIndexLifecycle'
import { codeIntelligenceService } from '@mods/project/main/code/Runtime'
import { ProjectSurfaceService } from '@mods/project/main/project/Service'
import { assembleScheduledTasksMod } from '@mods/scheduled-tasks/main'
import { createSystemRuntime, type SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import { ComputerUsePluginToolProvider } from '@plugins/computeruse/main/ComputerUsePluginToolProvider'
import { createLanceDbMemoryVectorBackend } from '@plugins/lancedb/main/MemoryVectorBackend'
import { createAgentKernelModule } from '@velaros-ai/agent'
import { renderTurnContextBlock, TurnContextMidRunNoteLead } from '@velaros-ai/agent'
import { AgentCapabilityApiVersion } from '@velaros-ai/agent/protocol/agent-capability'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Kernel } from '@velaros-ai/kernel/runtime'
import { MemoryVectorBackendId } from '@velaros-ai/memory/vector'
import { createModelKernelModule } from '@velaros-ai/model'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'
import type { AppResourcePluginId, CloudAccountSnapshot } from '@velaros/ipc'
import { app } from 'electron'

import { createDesktopBundledAgentModSelection } from '../../mods'
import { isDesktopPromptFeatureAvailable } from '../../shared/capabilities/DesktopPromptFeatures'
import { selectDesktopBundledModMainContributions } from '../../mods/mainCatalog'
import {
  BundledDesktopModMainTrustPolicy,
  createDesktopModContributedPublicCapabilityResolver,
  createDesktopModMainLifecycleDispatcher,
  type DesktopModMainLifecycleDispatcher,
} from '../../mods/mainRegistry'
import { DesktopSpaceService } from '../desktop/DesktopSpaceService'
import { DesktopSpaceSessions } from '../desktop/DesktopSpaceSessions'
import type { VelarOSDeploymentConfiguration } from '../EnvSchema'
import { readVelarOSDeploymentConfiguration } from '../EnvSchema'
import { createExecutionRuntime } from '../execution/Runtime'
import { AgentFeedbackService } from '../feedback/AgentFeedbackService'
import { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import {
  createDesktopAgentExecutionScope,
  createDesktopImplicitBackgroundWait,
  DesktopAgentCapabilityRuntime,
} from '../kernel/AgentCapabilityRuntime'
import { DesktopAgentModRuntime } from '../kernel/AgentModRuntime'
import type { ModCapabilityBrokerPorts } from '../kernel/ModCapabilityBroker'
import { DesktopModService } from '../kernel/ModService'
import { OfficialModMarketClient } from '../kernel/OfficialModMarketClient'
import { wireKnowledgeProjectSync } from '../knowledge/ProjectSyncWiring'
import { createKnowledgeRuntime } from '../knowledge/Runtime'
import { KnowledgeService } from '../knowledge/Service'
import { ModelService } from '../model/Service'
import { httpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'
import {
  createDesktopAgentModPackReader,
  DesktopAgentModPackStore,
} from '../storage/kernel/AgentModPackStore'
import { DesktopKernelStateBackend } from '../storage/kernel/DesktopKernelStateBackend'
import { WhisperTranscriptionService } from '../storage/speech/WhisperTranscriptionService'
import { ModToolProvider } from '../tools/ModToolProvider'
import { ToolService } from '../tools/Service'
import { setAgentModToolCatalog } from '../tools/ToolCollections'

import { assembleAccount } from './composition/account'
import { assembleChat } from './composition/chat'
import { assembleChatStores } from './composition/chatStores'
import { assembleConfigFoundation } from './composition/config'
import { assembleExternalAgent } from './composition/externalAgent'
import {
  createBridgeHostIdentityPort,
  createProviderWorkspacePort,
} from './composition/externalAgentPorts'
import { assembleHooks } from './composition/hooks'
import { assembleMemoryAdapter } from './composition/memory'
import { assembleModPermissions } from './composition/modPermissions'
import { assembleModMarkets, assembleSkillCatalog } from './composition/skills'
import { assembleTools } from './composition/tools'
import { createWebConversationSessionPort } from './composition/webConversationSession'
import type {
  KnowledgeRuntime,
  MemoryRuntime,
  ResolvedMemoryRuntime,
  ServiceBundle,
  SystemRuntime,
  WorkspaceRuntime,
} from './RuntimeTypes'

function isOnlineVelarManagedModelAvailable(snapshot: Nullable<CloudAccountSnapshot>): boolean {
  if (!snapshot || snapshot.runtime?.connection === 'offline-grace') return false
  return Boolean(
    snapshot.managedModels?.some(
      (managedModel) => managedModel.providerId === 'velar' && managedModel.enabled
    ) || snapshot.managedModel?.enabled
  )
}

/**
 * 主进程依赖组装器。
 *
 * `createServiceBundle` 是一个薄编排器：按依赖序调用 `composition/<domain>.ts` 的装配函数
 * （窄输入、单域输出），再把各域产出聚合成 IPC 层消费的 {@link ServiceBundle}。构造顺序即
 * 隐性依赖，编排器保持与拆分前一致的线性序。
 *
 * ## Chat 相关 wiring（见 `composition/chat.ts`）
 * ```
 * ChatStateStore / ChatPayloadStore / ActiveContextStore
 *   → ContextRetrievalService(session)
 *   → SessionSearchService(stateStore)
 *
 * createExecutionRuntime(…, activeContextStore, chatPayloadStore, contextRetrievalService)
 *   → ExecutionService + SoloExecutionService + AgentRunner
 *
 * ChatExecutionCoordinator(solo, ChatMessageHelper, config)
 * ChatService(execution, coordinator, stores…, contextRetrieval, sessionSearch)
 * ```
 *
 * IPC 层在 MainServices 注册 {@link ChatIpc}，不经过 Composition。
 */
class MainComposition {
  constructor(
    private readonly modelRuntime: ModelRuntimeComposition,
    private readonly desktopActions: SystemRuntimeDesktopActions = {},
    private readonly deploymentConfiguration: VelarOSDeploymentConfiguration = readVelarOSDeploymentConfiguration()
  ) {}

  /** 创建完整的主进程服务包；调用方只需要 warmup/register/dispose。 */
  public createServiceBundle(): ServiceBundle {
    const deploymentConfiguration = this.deploymentConfiguration

    // Phase 0：配置与横向基础单例（配置服务 / 治理会话注册处 / 系统通知）。
    const {
      configStore,
      configService,
      contextGovernanceSessions,
      turnContextAppendHub,
      systemNotificationService,
    } = assembleConfigFoundation(
      this.modelRuntime.providerCollection,
      this.modelRuntime.providerScriptRegistry
    )

    // Phase 1：账号 + 云端 + 托管资源插件（共享可变绑定收进此域，惰性只读经 getter 暴露）。
    const account = assembleAccount({
      configService,
      deploymentConfiguration,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
    })
    const agentFeedbackService = new AgentFeedbackService(account.cloudAccountService, {
      appVersion: app.getVersion() || 'development',
      logDirectory: storagePathService.getLogsDir(),
    })

    // Phase 2：技能 / 自定义子智能体仓库（市场客户端要等唯一安装器就位，见 Phase 12 之后）。
    const {
      skillFileStore,
      modSkillProvider,
      bundledSkillProvider,
      customAgentFileStore,
      modSubAgentTypeProvider,
    } = assembleSkillCatalog()

    // Phase 3：工具注册表与内置工具引导器（执行 runtime / web 会话工具 / ToolService 共用同一份）。
    const { toolRegistry, toolBootstrap } = assembleTools(this.modelRuntime.providerScriptRegistry)
    const isAppResourcePluginAvailable = (id: AppResourcePluginId): boolean =>
      account.appResourcePluginService
        .listCatalog()
        .plugins.some((plugin) => plugin.id === id && plugin.status === 'available')
    const computerUsePluginTools = new ComputerUsePluginToolProvider()
    const synchronizeComputerUsePlugin = (): void => {
      if (isAppResourcePluginAvailable('computeruse'))
        toolRegistry.registerProvider(computerUsePluginTools)
      else toolRegistry.unregisterProvider(computerUsePluginTools.id)
    }
    account.appResourcePluginInstaller.registerRuntimeSynchronizer(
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
      onProjectFilesChanged: (event) => {
        if (event.source === 'file-change-transaction') {
          projectCodeIndexLifecycle.scheduleProjectCodeGraphSync(event.rootPath)
        }
      },
      turnContextAppendHub,
    })
    const systemRuntime = createSystemRuntime(workspaceRuntime, this.desktopActions)
    const desktopSpaceSessions = new DesktopSpaceSessions(
      workspaceRuntime.workspaceRootService,
      () => systemRuntime.systemDomainService.listIntegrationDescriptors()
    )
    const memoryRuntime = createMemoryRuntime()
    const knowledgeRuntime = createKnowledgeRuntime(
      configStore,
      httpClient,
      this.modelRuntime.modelAdapterRegistry,
      this.modelRuntime.providerCollection,
      {
        isManagedModelAvailable: () =>
          isOnlineVelarManagedModelAvailable(account.getCurrentCloudAccountSnapshot()),
      }
    )
    const knowledgeService = new KnowledgeService(knowledgeRuntime.knowledgeDomainService)
    // 项目打开即建一次索引：知识检索在没人先同步过的工作区里恒为空，而在这条线接上之前，
    // 「谁来建索引」根本没有答案（设置页没入口、生命周期没挂钩）。走既有的工作区根事件位，
    // 不新造项目生命周期；节流与 best-effort 在 wiring 内部。
    wireKnowledgeProjectSync(workspaceRuntime.workspaceRootService, knowledgeService)

    // Phase 5：聊天持久化与检索层（先于执行 runtime 构造，供其直接消费）。
    const {
      activeContextStore,
      chatPayloadStore,
      chatStateStore,
      contextRetrievalService,
      sessionSearchService,
    } = assembleChatStores({ contextGovernanceSessions })

    // Velar Hooks 事件总线：网关/HTTP 晚于 chat/scheduler 才接线，总线本身按原装配序此处构造。
    const velarHookRuntime = new VelarHookRuntime()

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
    // 记忆工具（memory:save / memory:search / …）与自动采集必须落在同一个权威层上：
    // 建工具上下文的两处装配件（执行 runtime / 网页会话桥）从此收这个带后端的 runtime，
    // 而不是只带 SQLite 树领域服务的裸 memoryRuntime。
    const resolvedMemoryRuntime: ResolvedMemoryRuntime = {
      ...memoryRuntime,
      memoryStoreBackend: memoryStore.store,
      isSessionMemoryReadAllowed: (sessionId) =>
        agentModRuntimeRef.current?.isModActive(MemoryModId) === true &&
        configService.systemConfig.memory.enabled &&
        sessionMemoryCaptureStore.isRecallAllowed(sessionId),
      isSessionMemoryWriteAllowed: (sessionId) =>
        agentModRuntimeRef.current?.isModActive(MemoryModId) === true &&
        configService.systemConfig.memory.enabled &&
        configService.systemConfig.memory.capture.chat &&
        sessionMemoryCaptureStore.isCaptureAllowed(sessionId),
    }

    // Phase 6.5：进程内 Kernel + Agent 领域 mod 装载器。
    //
    // Loader 构造在执行 runtime **之前**：拦截 seam 派发器必须先就位才能注入
    // ContextBuilder / ExecutionService；真正的 pack 装载（IO）留到 MainServices.warmup
    // 调 `modService.assemble()` 触发唯一 Mod 入口（pack 清单 owner 是本地 pack store）。
    //
    // Ring 0 权限 broker 在这里注入（裁决 9 的另一半）。缺省的 `DenyAllKernelPermissionBroker`
    // 对**任何**声明了权限位的能力操作恒 deny，而产品里此前不存在把它变成 granted 的任何路径
    // ——那不是 fail-closed，是没有出路的砖。注入的 broker 保留默认 deny 铁律，只是补上出路：
    // 查 per-mod 已授权集 → 未授权则弹原生授权模态 → 批准记忆化 → 设置页可撤销。
    // **这不是「临时放行」**：每一位仍需用户显式 grant，可审计、可撤销、不跨 mod 泛化。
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
    const scheduledTasksDelivered = bundledPacks.some(
      (pack) => pack.id === bundledModSelection.serviceModIds.scheduledTasks
    )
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

    // TODO[主链路-04]: 构建 Agent 执行 runtime；里面会 new AgentRunner、ExecutionService、SoloExecutionService，是模型一轮执行的核心对象池。
    const executionRuntime = createExecutionRuntime(
      workspaceRuntime,
      systemRuntime,
      desktopSpaceSessions,
      resolvedMemoryRuntime,
      knowledgeRuntime,
      configService,
      toolRegistry,
      activeContextStore,
      chatPayloadStore,
      contextRetrievalService,
      contextGovernanceSessions,
      turnContextAppendHub,
      this.modelRuntime,
      agentFeedbackService,
      // 通知服务唯一注入点：runtime 工厂内部自行 attach 到 contextHelper。
      systemNotificationService,
      agentModRuntime.hooks,
      () => agentModRuntime.getSurfaceSnapshot(),
      (feature) =>
        isDesktopPromptFeatureAvailable(feature, {
          isModActive: (modId) => agentModRuntime.isModActive(modId),
          isPluginAvailable: isAppResourcePluginAvailable,
        }),
      () => account.getCurrentCloudAccountSnapshot()
    )
    // mod 投影落点：工具注册表与提示词段注册表。内置轴 mod 的贡献 Desktop 已直连消费，
    // 这里只落 pack 贡献（投影与直连逐项等价，载荷对象同一性由 Loader 保证）。
    const modToolProvider = new ModToolProvider()
    const registeredModSegmentIds = new Set<string>()
    agentModRuntime.bindSinks({
      prepare: (projection) => {
        const candidate = new ModToolProvider()
        const diagnostics = candidate.setSurface(projection.tools, projection.surface)
        if (diagnostics.length > 0)
          throw new AppError('VALIDATION', diagnostics.map((entry) => entry.message).join('\n'))
        toolRegistry.assertProviderRegistration(candidate)
        executionRuntime.promptRegistry.clone().registerMany([...projection.surface.promptSegments])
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
      promptSegments: (segments) => {
        const nextIds = new Set(segments.map((segment) => segment.id))
        for (const id of registeredModSegmentIds) {
          if (!nextIds.has(id)) executionRuntime.promptRegistry.suppress(id, 'mod deactivated')
        }
        for (const id of nextIds) executionRuntime.promptRegistry.restore(id)
        executionRuntime.promptRegistry.registerMany([...segments])
        registeredModSegmentIds.clear()
        for (const id of nextIds) registeredModSegmentIds.add(id)
      },
      // 技能轴：整批重放（停用即该 mod 的技能从库中消失，免重启），回诊断进 mod 注册表页。
      // 技能轴另收一份宿主端口（设置分片读写）：贡献级停用位就落在那里。
      skills: (records, context) => modSkillProvider.setContributions(records, context),
      // 子 agent 类型轴：同一条整批重放语义（停用即该 mod 的类型不再可派发）。
      subAgentTypes: (records) => modSubAgentTypeProvider.setContributions(records),
    })
    // 能力模块由各领域包唯一拥有；Desktop 只注入本产品现成的 registry/runtime 实例。
    kernelRuntime.registerModule(
      createModelKernelModule({ registry: this.modelRuntime.modelAdapterRegistry })
    )
    // Phase 7：外部网页模型 loopback 桥（web 会话工具目录/执行 + 扩展安装桥）。
    // 运行时在这一层收束成三个端口；桥的装配面不认识任何 Desktop 运行时。
    const { externalAgentBridgeService } = assembleExternalAgent({
      sessionPort: createWebConversationSessionPort({
        executionRuntime,
        toolRegistry,
        configService,
        memoryRuntime: resolvedMemoryRuntime,
        knowledgeRuntime,
        systemRuntime,
        workspaceRuntime,
      }),
      workspacePort: createProviderWorkspacePort(workspaceRuntime),
      identityPort: createBridgeHostIdentityPort(),
      toolRegistry,
    })

    // Phase 8：定时任务调度（回填 scheduling 能力到执行 contextHelper）。
    const scheduledTaskService = scheduledTasksDelivered
      ? assembleScheduledTasksMod({
          executionRuntime,
          configService,
          workspaceRuntime,
          systemNotificationService,
        }).scheduledTaskService
      : null

    // Phase 9：建议任务 Mod（task:flag 账本与采纳执行）。
    const { flaggedTaskService } = assembleFlaggedTasksMod({
      executionRuntime,
      configService,
      workspaceRuntime,
    })

    // Phase 10：聊天门面（环境回合上下文聚合 + 执行协调器 + ChatService）。
    const { chatService, turnContextFanIn, engineSessionLedger, engineSessionService } =
      assembleChat({
        executionRuntime,
        configService,
        isEngineRuntimeEnabled: () => true,
        workspaceRuntime,
        velarHookRuntime,
        memoryAdapter,
        sessionCaptureStore: sessionMemoryCaptureStore,
        memoryRuntime,
        chatPayloadStore,
        chatStateStore,
        activeContextStore,
        contextRetrievalService,
        sessionSearchService,
        turnContextAppendHub,
      })

    account.appResourcePluginInstaller.registerRuntimeSynchronizer('claude-agent', async () => {
      if (!isAppResourcePluginAvailable('claude-agent'))
        await chatService.disposeEnginePluginRuntime('claude-code')
    })
    account.appResourcePluginInstaller.registerRuntimeSynchronizer('codex-agent', async () => {
      if (!isAppResourcePluginAvailable('codex-agent'))
        await chatService.disposeEnginePluginRuntime('codex')
    })
    account.appResourcePluginInstaller.registerRuntimeSynchronizer('chatgpt', async () => {
      if (isAppResourcePluginAvailable('chatgpt')) await externalAgentBridgeService.initialize()
      else externalAgentBridgeService.dispose()
    })

    // velaros.agent 能力：进程内 module host 的 Agent 模块，实现仍是本进程
    // SoloExecutionService（唯一执行路）。聊天不经这里——它直连 Solo；本模块服务的是
    // 需要「以 agent 身份执行一次」的 mod 与外部能力消费者。
    kernelRuntime.registerModule(
      createAgentKernelModule({
        runtime: new DesktopAgentCapabilityRuntime(
          executionRuntime.soloExecutionService,
          createDesktopAgentExecutionScope(workspaceRuntime),
          {
            // 权限确认策略单源：与聊天主路读同一处用户设置，能力入口不另开一份真相。
            resolvePermissionConfirmationMode: () =>
              configService.systemConfig.advancedRuntime.permissionConfirmationMode,
            buildConsumeTurnContextNote: (sessionId, space) => () => {
              const snapshot = turnContextFanIn.peek(sessionId, space, {
                includeModelOnly: true,
              })
              if (snapshot.deltas.length === 0 && snapshot.overflowNotes.length === 0) return null
              const block = renderTurnContextBlock({
                anchors: [],
                overflowNotes: snapshot.overflowNotes,
                deltas: snapshot.deltas,
              })
              if (!block) return null
              turnContextFanIn.commit(sessionId, snapshot.observedThrough, snapshot.deltas)
              return `${TurnContextMidRunNoteLead}\n${block}`
            },
            bindBackgroundJobs: (sessionId) => {
              const jobs = executionRuntime.backgroundJobManager
              return {
                awaitPendingBackgroundJobs: createDesktopImplicitBackgroundWait(jobs, sessionId),
                readBackgroundJobOutput: async (input) => {
                  const record = input as { jobId: string; mode: 'incremental' | 'snapshot' }
                  const reader =
                    record.mode === 'snapshot'
                      ? jobs.snapshotOutputForSession.bind(jobs)
                      : jobs.readOutputForSession.bind(jobs)
                  return reader(sessionId, record.jobId)
                },
                waitBackgroundJobs: async (input) => jobs.waitForSession(sessionId, input as never),
                cancelBackgroundJob: async (input) => {
                  const record = input as { jobId: string }
                  const job = jobs.cancelForSession(sessionId, record.jobId)
                  if (!job) return null
                  return jobs.snapshotOutputForSession(sessionId, job.id)
                },
              }
            },
          }
        ),
      })
    )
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
    const { velarHookGuideRelay, velarHookCommandGateway, velarHookHttpServer } = assembleHooks({
      velarHookRuntime,
      contextGovernanceSessions,
      chatService,
      scheduledTaskService,
      appResourcePluginService: account.appResourcePluginService,
      appResourcePluginInstaller: account.appResourcePluginInstaller,
      configService,
      modService,
      getOfficialPluginAccess: account.getOfficialPluginAccess,
      desktopActions: this.desktopActions,
    })

    // 两个市场，一个安装器：市场只管清单 / 下载 / 校验和，落盘全部走 modService.installStagedPack
    // （版本化寻址 + 一档回滚 + 两段式卸载）。构造放在 modService 之后是**依赖方向**的要求。
    const { skillMarketClient, customAgentMarketClient } = assembleModMarkets(modService)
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
      kernelRuntime,
      kernelStateBackend,
      modMainContributions,
      agentModRuntime,
      modService,
      modCapabilityBroker,
      modPermissionGrantStore,
      cloudAccountService: account.cloudAccountService,
      desktopUpdateService: account.desktopUpdateService,
      configService,
      providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
      // TODO[主链路-05]: ChatService 是 chat:send 进入业务层后的门面；它会把请求交给 ChatExecutionCoordinator 进入统一执行路径。
      chatService,
      engineSessionLedger,
      engineSessionService,
      externalAgentBridgeService,
      velarHookRuntime,
      velarHookCommandGateway,
      velarHookHttpServer,
      velarHookGuideRelay,
      desktopSpaceService: new DesktopSpaceService(
        systemRuntime.systemDomainService,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceDomainService,
        workspaceRuntime.projectDiscoveryService,
        desktopSpaceSessions,
        executionRuntime.browserRuntime,
        configService,
        executionRuntime.agentModelResolver,
        workspaceRuntime.workspaceCollaborationCoordinator,
        velarHookRuntime
      ),
      projectSurfaceService: new ProjectSurfaceService(
        projectCodeIndexLifecycle,
        workspaceRuntime.workspaceRootService,
        workspaceRuntime.workspaceRunAttribution
      ),
      knowledgeService,
      memoryService: memoryAdapter.service,
      memoryStore,
      sessionMemoryCaptureStore,
      modelService: new ModelService({
        websiteOrigin: deploymentConfiguration.websiteOrigin,
        providerCollection: this.modelRuntime.providerCollection,
        providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
        providerModelCatalogService: this.modelRuntime.providerModelCatalogService,
      }),
      scheduledTaskService,
      flaggedTaskService,
      toolService: new ToolService(toolBootstrap, toolRegistry, configService),
      skillFileStore,
      modSkillProvider,
      bundledSkillProvider,
      customAgentFileStore,
      modSubAgentTypeProvider,
      officialModMarketClient,
      customAgentMarketClient,
      skillMarketClient,
      appResourcePluginInstaller: account.appResourcePluginInstaller,
      appResourcePluginService: account.appResourcePluginService,
      whisperTranscriptionService: new WhisperTranscriptionService(),
      // ExecutionService 暴露给 bundle 只是为了在 disposeAsync 时 flush 节流写盘；
      // Agent 聊天走 chatService -> ChatExecutionCoordinator -> Kernel session.call。
      executionService: executionRuntime.executionService,
      executionRuntime: {
        browserRuntime: executionRuntime.browserRuntime,
        agentModelResolver: executionRuntime.agentModelResolver,
        contextHelper: executionRuntime.contextHelper,
        dispose: () => executionRuntime.dispose(),
      },
    }
    modMainLifecycleDispatcher = createDesktopModMainLifecycleDispatcher({
      contributions: services.modMainContributions,
      services,
      trustPolicy: BundledDesktopModMainTrustPolicy,
    })
    return services
  }
}

export { resolveVelarHookEndpointFilePath } from './composition/hooks'
export type { KnowledgeRuntime, MemoryRuntime, ServiceBundle, SystemRuntime, WorkspaceRuntime }
export { MainComposition }
