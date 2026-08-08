// 域：Desktop 主进程**装配根**（谁在什么时候被造出来、按什么顺序接线）。
//
// **为什么需要这份导览**：本文件里的顺序不是风格，是硬约束——四处「谁必须早于谁」一旦调换
// 就是静默失效（不报错、不崩溃，只是某条链从此不工作）。新增装配时先读这四条。
//
// ## 四条顺序约束（改了会破什么）
//  1. **seam 派发器早于执行栈**：`agentModRuntime.seams` 必须在 `createExecutionRuntime` 之前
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
import { createAgentKernelModule } from '@velaros-ai/agent'
import {
  renderTurnContextBlock,
  TurnContextMidRunNoteLead,
} from '@velaros-ai/agent'
import { AgentCapabilityApiVersion } from '@velaros-ai/agent/protocol/agent-capability'
import { BrowserModId, createBrowserBundledModDefinition } from '@velaros-ai/browser/composition/mod'
import { createBrowserKernelModule } from '@velaros-ai/browser/runtime'
import { Log } from '@velaros-ai/core'
import { createDevelopmentBundledModDefinition } from '@velaros-ai/development/composition'
import { createGameBundledModDefinition } from '@velaros-ai/game/composition/mod'
import { GameModId } from '@velaros-ai/game/contracts'
import { Kernel } from '@velaros-ai/kernel/runtime'
import { MemoryVectorBackendId } from '@velaros-ai/memory/vector'
import { createModelKernelModule } from '@velaros-ai/model'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'
import { createProjectBundledModDefinition } from '@velaros-ai/project/composition'
import { createRemoteHostBundledModDefinition } from '@velaros-ai/remote-host/composition/mod'
import { RemoteHostModId } from '@velaros-ai/remote-host/contracts'
import { createSystemBundledModDefinition } from '@velaros-ai/system/composition'
import { app } from 'electron'

import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import { DesktopSpaceService } from '../desktop/DesktopSpaceService'
import { DesktopSpaceSessions } from '../desktop/DesktopSpaceSessions'
import type { VelarOSDeploymentConfiguration } from '../EnvSchema'
import { readVelarOSDeploymentConfiguration } from '../EnvSchema'
import { createExecutionRuntime } from '../execution/Runtime'
import { VelarHookRuntime } from '../hooks/VelarHookRuntime'
import {
  createDesktopAgentExecutionScope,
  DesktopAgentCapabilityRuntime,
} from '../kernel/AgentCapabilityRuntime'
import { DesktopAgentModRuntime } from '../kernel/AgentModRuntime'
import type { ModCapabilityBrokerPorts } from '../kernel/ModCapabilityBroker'
import { DesktopModService } from '../kernel/ModService'
import { wireKnowledgeProjectSync } from '../knowledge/ProjectSyncWiring'
import { createKnowledgeRuntime } from '../knowledge/Runtime'
import { KnowledgeService } from '../knowledge/Service'
import { createMemoryRuntime } from '../memory/Runtime'
import { createDesktopMemoryVectorBackend } from '../memory/VectorIndexBackend'
import { ModelService } from '../model/Service'
import { buildPetSoulContext } from '../pet/PetSoulContext'
import { RealtimeAudioService } from '../realtimeAudio/Service'
import { SessionMemoryCaptureStore } from '../storage/chat/SessionMemoryCaptureStore'
import { httpClient } from '../storage/core/HttpClient'
import { storagePathService } from '../storage/core/PathService'
import {
  createDesktopAgentModPackReader,
  DesktopAgentModPackStore,
} from '../storage/kernel/AgentModPackStore'
import { RealtimeAudioCredentialStore } from '../storage/speech/RealtimeAudioCredentialStore'
import { WhisperTranscriptionService } from '../storage/speech/WhisperTranscriptionService'
import { createSystemRuntime, type SystemRuntimeDesktopActions } from '../system/Runtime'
import { ModToolProvider } from '../tools/ModToolProvider'
import { ToolService } from '../tools/Service'
import { setAgentModToolCatalog } from '../tools/ToolCollections'
import { ProjectMemoryLifecycle } from '../workspace/project/ProjectMemoryLifecycle'
import { ProjectSurfaceService } from '../workspace/project/Service'
import { createWorkspaceRuntime } from '../workspace/Runtime'

import { assembleAccount } from './composition/account'
import { assembleChat } from './composition/chat'
import { assembleChatStores } from './composition/chatStores'
import { assembleConfigFoundation } from './composition/config'
import { assembleExternalAgent } from './composition/externalAgent'
import {
  createBridgeHostIdentityPort,
  createProviderWorkspacePort,
} from './composition/externalAgentPorts'
import { assembleFlaggedTask } from './composition/flaggedTask'
import { assembleHooks } from './composition/hooks'
import { assembleMemoryAdapter } from './composition/memory'
import { assembleModPermissions } from './composition/modPermissions'
import { assemblePet } from './composition/pet'
import { assembleRemoteHosts } from './composition/remoteHosts'
import { assembleScheduler } from './composition/scheduler'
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
      providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
      velarCloudRuntime: this.modelRuntime.velarCloudRuntime,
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

    // Phase 4：领域 runtime 工厂按领域拆分，便于阅读每个子系统的存储和领域服务组合。
    const projectMemoryLifecycle = new ProjectMemoryLifecycle(codeIntelligenceService)
    const workspaceRuntime = createWorkspaceRuntime(configStore, {
      onProjectFilesChanged: (event) => {
        if (event.source === 'file-change-transaction') {
          projectMemoryLifecycle.scheduleProjectCodeGraphSync(event.rootPath)
        }
      },
      turnContextAppendHub,
    })
    const systemRuntime = createSystemRuntime(workspaceRuntime, configStore, this.desktopActions)
    const desktopSpaceSessions = new DesktopSpaceSessions(
      workspaceRuntime.workspaceRootService,
      () => systemRuntime.systemDomainService.listIntegrationDescriptors()
    )
    const memoryRuntime = createMemoryRuntime()
    const knowledgeRuntime = createKnowledgeRuntime(
      configStore,
      httpClient,
      this.modelRuntime.modelAdapterRegistry,
      this.modelRuntime.providerCollection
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
    // 派生索引在**宿主侧**构造：包内的嵌入端口是纯注入面（零 provider 假设），钥匙与向量模型
    // 只有壳知道。嵌入没配好时它返回 null → 派生层为空 → 叠加体与纯权威层逐字等价。
    const memoryVectorIndex = configService.systemConfig.memory.derivedIndexBackends.includes(
      MemoryVectorBackendId
    )
      ? createDesktopMemoryVectorBackend({
          configStore,
          providerCollection: this.modelRuntime.providerCollection,
          modelAdapterRegistry: this.modelRuntime.modelAdapterRegistry,
          httpClient,
        })
      : null
    const sessionMemoryCaptureStore = new SessionMemoryCaptureStore(
      storagePathService.getSessionMemoryCapturePath()
    )
    const { memoryAdapter, memoryStore } = assembleMemoryAdapter({
      memoryRuntime,
      configService,
      workspaceRuntime,
      derivedIndexBackends: memoryVectorIndex ? [memoryVectorIndex] : [],
      sessionCaptureStore: sessionMemoryCaptureStore,
    })
    // 记忆工具（memory:save / memory:search / …）与自动采集必须落在同一个权威层上：
    // 建工具上下文的两处装配件（执行 runtime / 网页会话桥）从此收这个带后端的 runtime，
    // 而不是只带 SQLite 树领域服务的裸 memoryRuntime。
    const resolvedMemoryRuntime: ResolvedMemoryRuntime = {
      ...memoryRuntime,
      memoryStoreBackend: memoryStore.store,
    }

    // Phase 6.5：进程内 Kernel + Agent 领域 mod 装载器。
    //
    // Loader 构造在执行 runtime **之前**：拦截 seam 派发器必须先就位才能注入
    // ContextBuilder / ExecutionService；真正的 pack 装载（IO）留到 MainServices.warmup
    // 调 `modService.assembleAgentAxis()` 触发（pack 清单 owner 是本地 pack store）。
    //
    // Ring 0 权限 broker 在这里注入（裁决 9 的另一半）。缺省的 `DenyAllKernelPermissionBroker`
    // 对**任何**声明了权限位的能力操作恒 deny，而产品里此前不存在把它变成 granted 的任何路径
    // ——那不是 fail-closed，是没有出路的砖。注入的 broker 保留默认 deny 铁律，只是补上出路：
    // 查 per-mod 已授权集 → 未授权则弹原生授权模态 → 批准记忆化 → 设置页可撤销。
    // **这不是「临时放行」**：每一位仍需用户显式 grant，可审计、可撤销、不跨 mod 泛化。
    // §15 分档执法要的「调用方信任级」只有 modService 的激活态报告能回答，而它在本函数更靠后
    // 才构造（依赖 kernelRuntime）。用延迟解引用的闭包接上：判定发生在运行期，那时 modService
    // 早已装好；万一装配窗口内就来了一次判定，回 null = 未知信任级 = 按官方专属拒，仍 fail-closed。
    let modServiceRef: Nullable<DesktopModService> = null
    const { modPermissionGrantStore, modPermissionBroker } = assembleModPermissions({
      resolveTrust: (modId) => modServiceRef?.resolveShellCapabilityOrigin(modId)?.trust ?? null,
    })
    const kernelRuntime = new Kernel({
      permissionBroker: modPermissionBroker,
      lifecycleFailureMode: 'degrade',
      onLifecycleFailure: ({ phase, error }) => {
        Log.tag('DesktopKernel').warn(`kernel.${phase}_failed`, {
          error: error.message,
          hint: phase === 'start'
            ? 'Desktop continues without in-process Kernel capabilities; mods requiring them stay inactive.'
            : 'Desktop shutdown continues after Kernel capability cleanup failure.',
        })
      },
    })
    const bundledAgentModPacks = [
      createSystemBundledModDefinition(),
      createProjectBundledModDefinition(),
      createDevelopmentBundledModDefinition(),
      createBrowserBundledModDefinition(),
      createGameBundledModDefinition(),
      createRemoteHostBundledModDefinition(),
    ]
    /**
     * 随包官方件里，哪些是**用户可选能力**（Mods 页可见、可停、无卸载）。
     *
     * 这一位由壳显式持有，不进 mod manifest——可选性是产品决定，mod 无权自报（自报的下场是
     * 恶意 mod 自称基础设施把自己藏起来）。名单外的随包件是基础设施，注册表不展示。
     *
     * 注意 browser 与 game / remote-host 的差别只在**默认态**：browser `defaultEnabled: true`
     * （浏览器工作区默认可用是铁律），game / remote-host 默认关。可选性与默认态是两位，
     * 不能互相反推（§14 实现修正）。
     */
    const optionalBundledModIds = new Set<string>([BrowserModId, GameModId, RemoteHostModId])
    const agentModPackStore = new DesktopAgentModPackStore(
      undefined,
      undefined,
      bundledAgentModPacks,
      optionalBundledModIds
    )
    const agentModRuntime = new DesktopAgentModRuntime({
      versions: {
        velarosVersion: kernelRuntime.version,
        agentApiVersion: AgentCapabilityApiVersion,
        shellVersion: app.getVersion(),
      },
      // 信任级由安装器盖章（验签通过才是 marketplace-signed），Loader 读到的 manifest 里
      // 那一栏因此是宿主的判定而不是 pack 作者的自述——T3 原生档的门这才关得住。
      reader: createDesktopAgentModPackReader(bundledAgentModPacks, (packDirectory) =>
        agentModPackStore.resolveDiskTrust(packDirectory)
      ),
      // `ui.settings` 的下半身：声明 → 控件 → 落盘这条链早就通了，缺的是运行态读回来这一跳。
      // 落点经此端口按 mod 现取分片，值因此真的能改变行为，而不是一个面向第三方作者开放的死旋钮。
      modSettings: {
        read: (modId) => configService.readModSettings(modId),
        patch: (modId, values) => void configService.patchModSettings(modId, values),
      },
    })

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
      // 通知服务唯一注入点：runtime 工厂内部自行 attach 到 contextHelper。
      systemNotificationService,
      agentModRuntime.seams,
      () => agentModRuntime.isModActive(GameModId),
      () => agentModRuntime.getSurfaceSnapshot()
    )
    // mod 投影落点：工具注册表与提示词段注册表。内置轴 mod 的贡献 Desktop 已直连消费，
    // 这里只落 pack 贡献（投影与直连逐项等价，载荷对象同一性由 Loader 保证）。
    const modToolProvider = new ModToolProvider()
    const registeredModSegmentIds = new Set<string>()
    // 远程能力节点：默认不启用的 bundled mod。领域代码全在 @velaros-ai/remote-host/composition，
    // 这里只有端口适配与启停门控（§16.2 薄壳可拆铁律②）。
    const { remoteHostService, startRemoteHosts, stopRemoteHosts } = assembleRemoteHosts({
      toolRegistry,
      isModEnabled: () => agentModRuntime.isModActive(RemoteHostModId),
      readModSettings: () => agentModRuntime.readModSettings(RemoteHostModId),
    })
    let remoteHostsRunning = false
    agentModRuntime.bindSinks({
      surface: (surface) => {
        setAgentModToolCatalog(surface)
        toolRegistry.setAgentModSurface(surface)
        // 启停跟着 mod 激活态走：启用才建连接，停用即整批摘除工具面（§16.3 停用净退场）。
        const shouldRun = agentModRuntime.isModActive(RemoteHostModId)
        if (shouldRun === remoteHostsRunning) return
        remoteHostsRunning = shouldRun
        if (shouldRun) startRemoteHosts()
        else stopRemoteHosts()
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
    kernelRuntime.registerModule(
      createBrowserKernelModule({ runtime: executionRuntime.browserRuntime })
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
      identityPort: createBridgeHostIdentityPort({
        cloudAccountService: account.cloudAccountService,
        getWebAgentBridgeAccess: account.getWebAgentBridgeAccess,
      }),
      toolRegistry,
    })

    // Phase 8：定时任务调度（回填 scheduling 能力到执行 contextHelper）。
    const { scheduledTaskService } = assembleScheduler({
      executionRuntime,
      configService,
      workspaceRuntime,
      systemNotificationService,
    })

    // Phase 9：建议任务卡（flag_task 账本与采纳执行）。
    const { flaggedTaskService } = assembleFlaggedTask({
      executionRuntime,
      configService,
      workspaceRuntime,
    })

    // Phase 10：聊天门面（环境回合上下文聚合 + 执行协调器 + ChatService）。
    const { chatService, turnContextFanIn, engineSessionLedger, engineSessionService } =
      assembleChat({
        executionRuntime,
        configService,
        workspaceRuntime,
        velarHookRuntime,
        memoryAdapter,
        memoryRuntime,
        chatPayloadStore,
        chatStateStore,
        activeContextStore,
        contextRetrievalService,
        sessionSearchService,
        turnContextAppendHub,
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
              turnContextFanIn.commit(sessionId, snapshot.observedThrough)
              return `${TurnContextMidRunNoteLead}\n${block}`
            },
            bindBackgroundJobs: (sessionId) => {
              const jobs = executionRuntime.backgroundJobManager
              return {
                awaitPendingBackgroundJobs: async () => {
                  const snapshots = await jobs.waitForSession(sessionId, {})
                  return snapshots.length > 0
                },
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
    const modService = new DesktopModService(agentModPackStore, agentModRuntime, modPermissionGrantStore, {
      onDisabled: (modId) =>
        modId === GameModId
          ? executionRuntime.contextHelper.disposeAllGameSessions()
          : undefined,
      onUninstalled: (modId) => modPermissionGrantStore.revokeAll(modId).then(() => undefined),
    })
    // 上面那个 `resolveTrust` 闭包的落点：这一行之后，权限分档才拿得到真实信任级。
    modServiceRef = modService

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

    // Phase 12：桌宠管家 + 主动陪伴。
    const { petProactiveCompanionService } = assemblePet({
      executionRuntime,
      configService,
      memoryRuntime,
      scheduledTaskService,
      velarHookCommandGateway,
      desktopActions: this.desktopActions,
      getCurrentCloudAccountSnapshot: account.getCurrentCloudAccountSnapshot,
    })

    // 两个市场，一个安装器：市场只管清单 / 下载 / 校验和，落盘全部走 modService.installStagedPack
    // （版本化寻址 + 一档回滚 + 两段式卸载）。构造放在 modService 之后是**依赖方向**的要求。
    const { skillMarketClient, customAgentMarketClient } = assembleModMarkets(modService)
    // 壳 UI 贡献的 `invoke-capability` 出口（蓝图 10.4）：四个端口在这里绑到真实的进程内
    // Kernel 与 mod 门面上——权限判定走 host 自己的 Ring 0 broker（未注入策略 = 默认 deny），
    // 装配层不提供任何「临时放行」的替代实现。
    const modCapabilityBroker: ModCapabilityBrokerPorts = {
      resolveCapability: (capabilityId) => kernelRuntime.resolveCallableCapability(capabilityId),
      requestPermission: (capabilityId, request, attribution) =>
        kernelRuntime.requestCapabilityPermission(capabilityId, request, attribution),
      resolveOrigin: async (modId) => modService.resolveShellCapabilityOrigin(modId),
      audit: (entry) => {
        Log.tag('ModCapabilityBroker').info('mod.capability_invocation', { ...entry })
      },
    }

    // Service 层只拿自己需要的领域对象；IPC 适配器会在 MainServices 中注册。
    return {
      kernelRuntime,
      agentModRuntime,
      modService,
      modCapabilityBroker,
      modPermissionGrantStore,
      cloudAccountService: account.cloudAccountService,
      desktopUpdateService: account.desktopUpdateService,
      configService,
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
        projectMemoryLifecycle,
        workspaceRuntime.workspaceRootService
      ),
      knowledgeService,
      memoryService: memoryAdapter.service,
      memoryStore,
      sessionMemoryCaptureStore,
      modelService: new ModelService({
        websiteOrigin: deploymentConfiguration.websiteOrigin,
        modelAdapterRegistry: this.modelRuntime.modelAdapterRegistry,
        providerCollection: this.modelRuntime.providerCollection,
        providerScriptRegistry: this.modelRuntime.providerScriptRegistry,
      }),
      realtimeAudioService: new RealtimeAudioService(
        configService,
        new RealtimeAudioCredentialStore(),
        {
          velarClient: account.cloudAccountService,
          companionContextProvider: () =>
            buildPetSoulContext({
              memoryDomain: memoryRuntime.memoryDomainService,
              memoryEnabled: configService.systemConfig.memory.enabled,
              ownerDisplayName: account.getCurrentCloudAccountSnapshot()?.account.displayName,
            }),
        }
      ),
      petProactiveCompanionService,
      scheduledTaskService,
      flaggedTaskService,
      toolService: new ToolService(toolBootstrap, toolRegistry, configService),
      skillFileStore,
      modSkillProvider,
      bundledSkillProvider,
      customAgentFileStore,
      modSubAgentTypeProvider,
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
        gameTurnContext: executionRuntime.gameTurnContext,
        dispose: () => {
          // 先摘远程连接再拆执行 runtime：反过来会让在途远程调用落到已拆掉的上下文上。
          remoteHostService.dispose()
          return executionRuntime.dispose()
        },
      },
    }
  }
}

export { resolveVelarHookEndpointFilePath } from './composition/hooks'
export type { KnowledgeRuntime, MemoryRuntime, ServiceBundle, SystemRuntime, WorkspaceRuntime }
export { MainComposition }
