// 域：Desktop 侧**执行栈装配**（把 Platform 的 agent 主干零件组装成能跑的 AgentRunner 与两个
// 执行服务）。本文件几乎全是接线，判决都在「用哪个实现、按什么顺序注入」上。
//
// ## 三处必须知道的接线判据（改了会破什么）
//  1. **两个 loop 都要收 `agentModSeams`**：`SoloStreamLoop` 与 `QueryLoop` 的构造末参。
//     ToolExecutor 每轮新建，seam 派发器只能沿装配链透传——漏传即 mod 的工具钩子静默失效
//     （不报错，只是钩子永不触发；这条已立为 Platform 侧判据）。
//  2. **`promptRegistry` 显式持有**：等价于 ContextBuilder 的默认注册表，但显式化是为了让 mod
//     装载后能往里追加声明段；改回默认注册表 = mod 的 promptSegments 轴无落点。
//  3. **模型运行时经 `DesktopModelRuntime` 剥壳**：Model 包返回的角色运行时不带 Kernel 运行档
//     语义，这里把宿主的 `modelSelection`/`modelRuntimeContext` 收窄回上游期望的形状；
//     直接把宿主对象递进去会让未知扩展字段污染 loop 合约。
//
// ## 组织
//  工具上下文与注册表 → 回合/运行上下文助手 → 两个 loop → AgentRunner →
//  ExecutionService（会话互斥与持久化）+ SoloExecutionService（Coordinator 的入口）。
//
//  上下文治理只有一个注入位：`contextGovernanceSessions`（宿主级单实例）同时喂 `TurnRunner`
//  （编译期治理）与两个 loop（缺页降级时强开 epoch）。v1 的 `AgentHistoryHelper` 注入已随
//  压缩机器整台拆除——loop 层不再改写历史。
import {
  type AgentModSeamDispatcher,
  type AgentModSurfaceSnapshot,
  AgentRunner,
  AgentSkillRepository,
  type ChatContextRetrievalService,
  ContextBuilder,
  type ContextGovernanceSessionRegistry,
  createBuiltInPromptRegistry,
  type ExecutionEventBus,
  ExecutionService,
  FileSkillProvider,
  InMemoryKernelBackgroundJobOutputStore,
  KernelBackgroundJobManager,
  LedgerExecutionSpanScopeFactory,
  ModelRuntime,
  PrimaryAgentProfile,
  QueryLoop,
  resolveAgentExecutionLimits,
  RunContext,
  type RunnerToolContextBuilder,
  SoloExecutionService,
  SoloStreamLoop,
  SubAgentGuidanceRelayRegistry,
  TeamModelRouter,
  TurnRunner,
  WriteLeaseCoordinator,
} from '@velaros-ai/agent'
import { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import { ComputerSidecarManager } from '@velaros-ai/computer/runtime'
import { toNullable } from '@velaros-ai/core'
import { defaultDenyApprovalPort } from '@velaros-ai/core/tool-contract'
import type { ExecutionRecord } from '@velaros-ai/core/types'
import type { TurnContextAppendHub } from '@velaros-ai/core/utils/TurnContextLedger'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import { GameTurnContextCoordinator } from '@velaros-ai/game/composition/turn-context'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'
import { BrowserWindow, dialog } from 'electron'

import {
  type DesktopBrowserSiteChangedEvent,
  type DesktopBrowserViewportChangedEvent,
  type DesktopProjectRootsChangedEvent,
} from '@velaros/ipc'
import { isScheduledTaskSessionId } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { AgentRoleEngine } from '../agent/AgentRoleEngine'
import { createDesktopContextDistiller } from '../agent/context/ContextDistillerWiring'
import { type CodingContextSignals, ToolContextBuilder } from '../agent/context/ToolContext'
import { customAgentFileStore } from '../agent/custom-agents/CustomAgentFileStore'
import {
  createDesktopAgentCapabilityPorts,
  createDesktopTeamModelRoutingPort,
  DesktopAgentSurfaceProfileProvider,
} from '../agent/DesktopAgentRuntimePolicy'
import { DesktopPromptFeaturePolicy } from '../agent/PromptFeaturePolicy'
import { DesktopSkillRoleIds, modSkillProvider, skillFileStore } from '../agent/skills'
import { desktopSubAgentTypeProvider, modSubAgentTypeProvider } from '../agent/sub-agents'
import { SubAgentDispatcher } from '../agent/SubAgentDispatcher'
import { SubAgentGuidanceRelayService } from '../agent/SubAgentGuidanceRelayService'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  ResolvedMemoryRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from '../bootstrap/RuntimeTypes'
import { BrowserUserScriptService } from '../browser/BrowserUserScriptService'
import { BrowserAutoSnapshotService } from '../BrowserSnapshot'
import type { ConfigService } from '../config/Service'
import type { DesktopSpaceSessions } from '../desktop/DesktopSpaceSessions'
import { readAgentExecutionLimitOverrides } from '../EnvSchema'
import { typedIpc } from '../ipc/TypedIpc'
import { createExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import { selectBrowserWebAuthnAccount } from '../security/BrowserWebAuthnAccountSelection'
import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../security/RendererIpcAdmission'
import { defaultRendererPermissionRequestGateway } from '../security/RendererPermissionRequestGateway'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'
import { storagePathService } from '../storage/core/PathService'
import type { SystemNotificationService } from '../system/notifications/SystemNotificationService'
import { resolveEffectiveDisabledToolNames } from '../tools/DesktopToolPermissionPolicy'
import {
  getToolCategoryId,
  getToolNamesForCategories,
  ToolCategoryToolNames,
} from '../tools/ToolCollections'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolContext } from '../tools/ToolTypes'
import {
  normalizeWorkspaceRelativePath,
  ProjectKernelExternalTouchCooldownMs,
} from '../workspace/domain/signals'

import { buildExecutionNotificationRequest } from './NotificationPresentation'

const KernelBackgroundJobStalledAfterMs = 120_000

/**
 * Model 包返回的角色运行时不携带 Kernel 运行档语义。
 *
 * Agent Runtime 的通用端口允许宿主附加未知字段；Desktop 在这里把具体 Model
 * 实现收窄成实际返回类型，避免未知扩展字段污染 SoloLoop 合约。
 */
class DesktopModelRuntime extends ModelRuntime {
  constructor(
    private readonly desktopModelCapability: ModelRuntimeComposition['agentModelRuntime']
  ) {
    super(desktopModelCapability)
  }

  public override createAgentProvider(selection: unknown) {
    return this.desktopModelCapability.createAgentProvider(
      asRecord(selection)?.modelSelection ?? selection
    )
  }

  public override resolveRoleRuntime(selection: unknown, runtimeContext?: unknown) {
    return this.desktopModelCapability.resolveRoleRuntime(
      asRecord(selection)?.modelSelection ?? selection,
      asRecord(runtimeContext)?.modelRuntimeContext ?? runtimeContext
    )
  }
}

/** 把浏览器站点变化广播给所有 renderer 窗口，保持侧边栏/状态栏同步。 */
function emitBrowserSiteChanged(event: DesktopBrowserSiteChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Browser_SiteChanged, event)
}

/** 把模型设置的页面 viewport 投影到固定尺寸的 renderer 浏览器外框。 */
function emitBrowserViewportChanged(event: DesktopBrowserViewportChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Browser_ViewportChanged, event)
}

/** 把模型工具或主进程触发的 workspace root 变化广播给 renderer。 */
function emitProjectRootsChanged(event: DesktopProjectRootsChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Project_RootsChanged, event)
}

/**
 * 创建智能体**执行运行时**（`AgentRunner` + `ExecutionService` + `SoloExecutionService`）。
 *
 * ## 组装要点
 * - `ToolContextBuilder`：注入 `activeContextStore`、`chatPayloadStore`、`contextRetrievalService`
 * - `AgentRunner`：`SoloStreamLoop`（主聊天）+ `QueryLoop`（子 `Agent dispatch`）
 * - `ExecutionService`：`session` 互斥、`pending input`/`confirm`、`execution` 持久化
 * - `SoloExecutionService`：`Coordinator` 调用的 `solo` 入口
 *
 * ## `Chat` 主链路对象
 * | 导出字段 | 用途 |
 * |----------|------|
 * | `executionService` | `abort`/`provideInput`/`confirm`、`ManagedExecution` |
 * | `soloExecutionService` | `ChatExecutionCoordinator.run` |
 * | `contextHelper` | 工具侧读 `active context` / `payload` / `retrieval` |
 *
 * 主 `Agent` 经 `SoloStreamLoop`；子任务经 `SubAgentDispatcher` + `QueryLoop`。
 */
function createExecutionRuntime(
  workspaceRuntime: WorkspaceRuntime,
  systemRuntime: SystemRuntime,
  desktopSpaceSessions: DesktopSpaceSessions,
  memoryRuntime: ResolvedMemoryRuntime,
  knowledgeRuntime: KnowledgeRuntime,
  configService: ConfigService,
  toolRegistry: ToolRegistry,
  activeContextStore: ActiveContextStore,
  chatPayloadStore: ChatPayloadStore,
  contextRetrievalService: ChatContextRetrievalService,
  chatStateStore: ChatStateStore,
  contextGovernanceSessions: ContextGovernanceSessionRegistry,
  turnContextAppendHub: TurnContextAppendHub,
  modelRuntime: ModelRuntimeComposition,
  systemNotificationService?: Pick<SystemNotificationService, 'send'>,
  /**
   * Agent mod 拦截 seam 派发器（机制②）。
   *
   * 缺省不注入时全链 no-op，上下文组装与会话生命周期逐字节不变。
   */
  agentModSeams?: AgentModSeamDispatcher,
  isGameModActive: () => boolean = () => false,
  getAgentModSurface: () => Nullable<AgentModSurfaceSnapshot> = () => null
): ExecutionRuntime {
  const executionLimits = resolveAgentExecutionLimits(readAgentExecutionLimitOverrides())
  // 提示词段注册表显式持有（等价于 ContextBuilder 的默认注册表），供 mod 装载后追加声明段。
  const promptRegistry = createBuiltInPromptRegistry()
  const contextBuilder = new ContextBuilder(promptRegistry, undefined, toNullable(agentModSeams))
  // 技能库一个、来源两个。装配序即重名裁决：技能库「后注册者覆盖先注册者」，
  // 因此本地文件技能排在 mod 技能**之后**——同 id 时用户手写的那份赢，mod 只留一条诊断。
  const skillRepository = new AgentSkillRepository([
    modSkillProvider,
    new FileSkillProvider(skillFileStore, DesktopSkillRoleIds),
  ])
  const contextHelper = new ToolContextBuilder(
    toolRegistry,
    activeContextStore,
    chatPayloadStore,
    contextRetrievalService,
    skillRepository
  )
  const gameTurnContext = new GameTurnContextCoordinator(turnContextAppendHub)
  contextHelper.configureGameRuntime({
    isActive: isGameModActive,
    turnContext: gameTurnContext,
  })
  const removeGameSessionDeleteListener = desktopSpaceSessions.addDeleteListener((sessionId) =>
    contextHelper.disposeGameSession(sessionId)
  )
  // 通知服务单一注入点：随参数进来就地 attach，装配方不再额外调用 setter（收掉双注入）。
  if (systemNotificationService) {
    contextHelper.attachSystemNotificationService(systemNotificationService)
  }
  // Model is an injected capability owned by the product composition root.
  // Agent Runtime no longer imports or discovers a concrete provider registry.
  const runtimeHelper = new DesktopModelRuntime(modelRuntime.agentModelRuntime)
  const turnHelper = new TurnRunner(toolRegistry, contextGovernanceSessions)
  // 上下文治理 v2 · I2 蒸馏器的**唯一**注入点（B2）。
  //
  // 注册表在装配 Phase 0 就造好，那时模型运行时还不存在——所以蒸馏器是**晚绑**进去的，
  // 而不是构造参数。晚绑立刻对已存在的会话生效（会话持有的是解析函数，不是实例）；
  // 一直不注入也只是让治理退化成纯机械（规划期记 `no-distiller`），不会静默假装蒸馏过。
  contextGovernanceSessions.setDistiller(
    createDesktopContextDistiller({
      configService,
      modelResolver: modelRuntime.agentModelResolver,
    })
  )
  const roleEngine = new AgentRoleEngine(skillRepository, isGameModActive)
  const primaryAgentProfile = new PrimaryAgentProfile(
    {
      getSkillMarkdownForRole: (roleId, selectedSkillIds, promptFeatures, capabilityScope) =>
        skillRepository.getSkillMarkdownForRole(
          roleId,
          selectedSkillIds,
          promptFeatures,
          capabilityScope
        ),
      listSkillsForRole: (roleId, selectedSkillIds, capabilityScope, promptFeatures) =>
        skillRepository.listSkillsForRole(
          roleId,
          selectedSkillIds,
          capabilityScope,
          undefined,
          promptFeatures
        ),
    },
    { getToolCategoryId }
  )
  // Desktop composition owns one Computer singleton. Agent tool contexts and
  // the injected Kernel capability both receive this same runtime instance.
  const computerRuntime = new ComputerSidecarManager()
  const browserRuntime = new ElectronBrowserRuntime(undefined, turnContextAppendHub)
  // 游戏能力的**长命宿主接线**（两格，缺一不可）。
  //
  // ① 壳侧宿主端口：让「用户在舞台上按启动」不必先等模型跑一轮，应用重启后也能直接开。
  //    这里给的全是长命服务，只有审批端口不同——壳没有回合，弹不出确认卡，因此 fail-closed 走
  //    deny：危险 dev 命令一律拒，人再回聊天里让 AI 带确认卡跑。游戏运行态仍由同一个能力对象
  //    持有，壳与 game:* 工具不各起一份（蓝图 §6.2）。
  //    **工程根由调用方声明、不在这里查**：上一版读 `getActiveRootPath(sessionId)`（工作区服务
  //    的运行态），而 game 会话的根是声明的（ChatSession.rootPath → sendChat.workspaceRoot →
  //    runWithRootOverride）。查镜像就会与舞台首帧读取竞态，净效果是「AI 读得到工程、舞台说
  //    没绑目录」且永不自愈。判决全文见 GameTools 的 DesktopGameStageHostFactory。
  // ② 会话作用域：工作区命令的 cwd 解析读 AsyncLocalStorage，而 agent 回合之外（舞台按钮、
  //    会话删除、窗口关闭、mod 停用）没人建过这个域——少了它，dev server 在 spawn 之前就抛
  //    「当前没有激活的工作区」，终止命令那一路更会被静默吞掉、把进程留到应用退出之后。
  //    补的域必须与 agent 回合**同根**（回合走的就是 runWithRootOverride），否则执行根落回
  //    会话 scratch 目录：轻则 dev server 跑错目录，重则 cwd 越出执行根被判 PERMISSION。
  //    已经在同一会话域里时不重进：重进会重置 agentSurfaceId，
  //    白套一层会让 agent 回合里的工作区副作用丢掉 surface 归属。
  contextHelper.configureGameHost({
    stageHostFactory: ({ sessionId, projectRoot, abortSignal }) => ({
      abortSignal,
      approval: defaultDenyApprovalPort,
      browserRuntime,
      sessionId,
      // 舞台上的启动永远是人当场发起的，不存在无人值守档。
      system: { canStartBackgroundCommands: () => true },
      project: {
        getRootPath: () => projectRoot,
        runCommand: (command, options, allowDangerous, commandSignal) =>
          workspaceRuntime.workspaceDomainService.runCommand(
            command,
            { ...options, sessionId },
            allowDangerous,
            commandSignal ?? abortSignal
          ),
      },
    }),
    sessionScope: (sessionId, projectRoot, action) =>
      workspaceRuntime.workspaceRootService.getCurrentSessionId() === sessionId
        ? action()
        : workspaceRuntime.workspaceRootService.runWithRootOverride(sessionId, projectRoot, action),
  })
  const rendererIpcTrustedOrigins = resolveTrustedRendererIpcOrigins()
  const browserAutoSnapshotService = new BrowserAutoSnapshotService(
    workspaceRuntime.workspaceRootService,
    browserRuntime
  )
  const browserUserScriptService = new BrowserUserScriptService(
    workspaceRuntime.workspaceRootService,
    browserRuntime
  )
  workspaceRuntime.workspaceRootService.addProjectRootsListener((event) => {
    const liveSessionIds = new Set(workspaceRuntime.workspaceRootService.listSessionIds())
    for (const sessionId of event.sessionIds) {
      if (!liveSessionIds.has(sessionId)) continue

      emitProjectRootsChanged({
        sessionId,
        overview: desktopSpaceSessions.getOverview(sessionId),
      })
    }
  })
  browserRuntime.setOptions({
    onSessionSiteChange: (sessionId, url, navigationHistory) => {
      workspaceRuntime.workspaceRootService.enterBrowserSiteContext(sessionId, url)
      emitBrowserSiteChanged({
        sessionId,
        overview: desktopSpaceSessions.getOverview(sessionId),
        navigationHistory,
      })
    },
    onSessionPageReady: (sessionId, url) => {
      browserAutoSnapshotService.schedule(sessionId, url)
      void browserUserScriptService.injectMatchingScripts(sessionId, url)
    },
    onSessionViewportChange: (sessionId, viewport) => {
      emitBrowserViewportChanged({ sessionId, viewport, changedAt: Date.now() })
    },
    onSessionClosed: (sessionId) => {
      browserAutoSnapshotService.clearSession(sessionId)
      workspaceRuntime.workspaceRootService.clearBrowserSiteContext(sessionId)
      emitBrowserSiteChanged({
        sessionId,
        overview: desktopSpaceSessions.getOverview(sessionId),
      })
    },
    resolveUnmanagedPermissionRequest: (input) =>
      shouldAdmitRendererIpcPermission(input, {
        trustedOrigins: rendererIpcTrustedOrigins,
      }),
    registerPermissionRequestHandler: (electronSession, handler) => {
      defaultRendererPermissionRequestGateway.install(electronSession)
      return defaultRendererPermissionRequestGateway.setBrowserPermissionRequestHandler(handler)
    },
    selectWebAuthnAccount: (request) =>
      selectBrowserWebAuthnAccount(request, async (options) => {
        const parent = BrowserWindow.getFocusedWindow()
        return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
      }),
  })
  // 主 Agent 提示词里的「可派发的自定义子智能体」清单：两来源同列（本地文件 + mod 贡献的类型），
  // 与设置页看到的是同一份——用户装了什么，模型就知道能派什么。
  const runContextHelper = new RunContext(contextBuilder, DesktopPromptFeaturePolicy, () => [
    ...customAgentFileStore.listDescriptors().map((descriptor) => ({
      id: descriptor.id,
      description: descriptor.description,
      base: descriptor.base,
    })),
    ...modSubAgentTypeProvider.listCatalog().map((entry) => ({
      id: entry.id,
      description: entry.description,
      base: entry.base,
    })),
  ])
  const modelRouter = new TeamModelRouter(createDesktopTeamModelRoutingPort(modelRuntime))
  const writeLeaseCoordinator = new WriteLeaseCoordinator()
  const guidanceRelayRegistry = new SubAgentGuidanceRelayRegistry()
  const guidanceRelayService = new SubAgentGuidanceRelayService(
    configService,
    modelRuntime.agentModelResolver
  )
  const agentRuntimeConfigService = {
    get chatConfig() {
      const chatConfig = configService.chatConfig
      return {
        modelSelection: {
          provider: chatConfig.provider,
          model: chatConfig.model,
          apiKey: chatConfig.apiKey,
          baseURL: chatConfig.baseURL,
        },
        systemPromptAppend: chatConfig.systemPromptAppend,
      }
    },
    get systemConfig() {
      const systemConfig = configService.systemConfig
      return {
        thinkingDepth: systemConfig.thinkingDepth,
        reasoningLanguage: systemConfig.reasoningLanguage,
        disabledToolNames: resolveEffectiveDisabledToolNames(systemConfig, toolRegistry.names),
        prompt: systemConfig.prompt,
        advancedRuntime: {
          maxConcurrentSubAgents: systemConfig.advancedRuntime.maxConcurrentSubAgents,
        },
        modelRuntimeContext: {
          providerRuntimeConfigs: systemConfig.providerRuntimeConfigs,
          openRouter: systemConfig.openRouter,
        },
      }
    },
  }
  const executionChatConfigResolver = createExecutionChatConfigResolver(
    modelRuntime.modelAdapterRegistry,
    modelRuntime.providerCollection
  )
  const backgroundJobManager = new KernelBackgroundJobManager({
    stalledAfterMs: KernelBackgroundJobStalledAfterMs,
    outputStore: new InMemoryKernelBackgroundJobOutputStore(),
    turnContextAppendHub,
    onTerminal: (job) => {
      if (!systemNotificationService) return
      systemNotificationService.send({
        source: 'background-execution',
        title:
          job.status === 'completed'
            ? 'Background task completed'
            : 'Background task needs attention',
        body: buildBackgroundJobNotificationBody(job),
        urgency: job.status === 'completed' ? 'normal' : 'attention',
      })
    },
  })
  const desktopAgentCapabilityPorts = createDesktopAgentCapabilityPorts(
    isGameModActive,
    getAgentModSurface
  )
  const subAgentDispatcher = new SubAgentDispatcher(
    modelRouter,
    writeLeaseCoordinator,
    agentRuntimeConfigService,
    guidanceRelayRegistry,
    desktopSubAgentTypeProvider,
    desktopAgentCapabilityPorts,
    backgroundJobManager,
    customAgentFileStore,
    executionLimits
  )
  // 执行观测旁账本工厂（D6 端口纪律）：与会话账本并列的执行账本，数据根下 storage/chat/execution-spans/
  // 平行分区，每会话一文件 append-only。注入主 Agent SoloStreamLoop → 产 run/turn/model/tool span；
  // 缺省不注入时全链 no-op。观测发射纯旁路，失败经 scope 内部隔离不影响执行主路。
  const executionSpanScopeFactory = new LedgerExecutionSpanScopeFactory({
    resolveLedgerPath: (sessionId) => storagePathService.getExecutionSpanLedgerPath(sessionId),
    // D3：prompt 审计侧信道与 span 账本平行分区（<sessionId>.prompts.jsonl，系统提示词全文之家）。
    resolvePromptAuditPath: (sessionId) => storagePathService.getPromptAuditLedgerPath(sessionId),
  })
  // 治理的回学信号不再走这条 capability observation 侧路：v2 的 outcome 就是**迁移事件流 + fault
  // 记账**，两者都由治理器直接写进每会话 JSONL（`createContextMigrationSinkFactory`），比 v1 只记
  // 路由打分严格更全，且天然可离线重放。这里刻意不留桥——同一份信号有两个出口就会有两份真相。
  // 工具上下文构建器适配到运行器端口：运行器只经窄端口装配，宿主域服务（system/workspace 等）对
  // 运行器不透明。此薄适配层把端口入参（Desktop BuildToolContextArgs 的超集）单向收窄回具体入参，
  // 令运行器无需把 Desktop 具体服务类型拖进内核契约（glue 层允许单次 as 桥接）。
  const runnerContextHelper: RunnerToolContextBuilder<ToolContext> = {
    buildToolContext: (args) =>
      contextHelper.buildToolContext({
        ...args,
        memoryDomainService: memoryRuntime.memoryDomainService,
        memoryStoreBackend: memoryRuntime.memoryStoreBackend,
        knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
        systemDomainService: systemRuntime.systemDomainService,
        workspaceRootService: workspaceRuntime.workspaceRootService,
        workspaceDomainService: workspaceRuntime.workspaceDomainService,
        workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
        browserRuntime,
        computerRuntime,
      } as Parameters<ToolContextBuilder['buildToolContext']>[0]),
  }
  // K2 拆仓现形(2026-07-24):@velaros-ai/agent 改经 dist d.ts 消费后,此处泛型推断
  // 会退化坍缩到约束默认 RunnerToolContext(src 直连时代推断为 ToolContext),连带
  // subAgentDispatcher/bindAgentRunner 两处误报不兼容。显式钉死 TToolContext=ToolContext
  // (即 src 时代的推断结果),类型语义与行为零变。
  const agentRunner = new AgentRunner<ToolContext>(
    {
      runtimeHelper,
      contextHelper: runnerContextHelper,
      primaryAgentStreamLoop: new SoloStreamLoop<ToolContext, ExecutionEventBus>(
        runtimeHelper,
        turnHelper,
        contextGovernanceSessions,
        runContextHelper,
        toolRegistry,
        executionSpanScopeFactory,
        executionLimits,
        toNullable(agentModSeams)
      ),
      queryLoop: new QueryLoop<ToolContext, ExecutionEventBus, CodingContextSignals>(
        runtimeHelper,
        turnHelper,
        contextGovernanceSessions,
        runContextHelper,
        roleEngine,
        toolRegistry,
        getToolNamesForCategories,
        // 观测（#37 阶段 C 片 2）：子 Agent 委派产独立顶层 run span，落父会话同一执行 span 账本。
        executionSpanScopeFactory,
        executionLimits,
        toNullable(agentModSeams)
      ),
      primaryAgentProfile,
      subAgentDispatcher,
    },
    {
      executionEnvironment: {
        run: ({ sessionId }, action) =>
          workspaceRuntime.workspaceRootService.runWithSessionContext(sessionId, () =>
            action({
              resourceId:
                workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId) ??
                workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)
                  ?.workspaceRoot ??
                workspaceRuntime.workspaceRootService.getSystemWorkspaceRootPath(sessionId),
              metadata: {
                browserSiteUrl:
                  workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)?.url,
              },
            })
          ),
      },
    },
    {
      capabilityPorts: desktopAgentCapabilityPorts,
      executionLimitOverrides: executionLimits,
      configService: agentRuntimeConfigService,
      toolRegistry,
      chatStateStore,
      // 桌面编码会话策略束（原 Desktop CodingSessionTracker 子类硬编码值，改为宿主注入基类追踪器）。
      codingSessionPolicy: {
        promptFeaturePolicy: DesktopPromptFeaturePolicy,
        toolCategoryToolNames: ToolCategoryToolNames,
        externalTouchCooldownMs: ProjectKernelExternalTouchCooldownMs,
        normalizeResourceId: normalizeWorkspaceRelativePath,
      },
      surfaceProfileProvider: new DesktopAgentSurfaceProfileProvider(isGameModActive),
    }
  )
  subAgentDispatcher.bindAgentRunner(agentRunner)

  const executionService = new ExecutionService(
    {
      getActiveResourceId: (sessionId) =>
        workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
      getExecutionResourceId: (sessionId) =>
        workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId) ??
        workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)?.workspaceRoot ??
        workspaceRuntime.workspaceRootService.getSystemWorkspaceRootPath(sessionId),
    },
    workspaceRuntime.workspaceAgentSignals,
    {
      authGate: cloudSessionAccess,
      executionRecordsPath: storagePathService,
      guidanceRelayRegistry,
      guidanceRelayService,
      collaborationCoordinator: workspaceRuntime.workspaceCollaborationCoordinator,
      notifyTerminalExecution: (execution) => {
        notifyExecutionFinished(systemNotificationService, execution)
      },
      // session:start / session:end 拦截 seam；未注入时 ExecutionService 走原路径。
      ...(agentModSeams ? { seams: agentModSeams } : {}),
    }
  )
  const soloExecutionService = new SoloExecutionService(executionService, agentRunner)

  return {
    executionService,
    soloExecutionService,
    promptRegistry,
    subAgentDispatcher,
    writeLeaseCoordinator,
    contextHelper,
    runContextHelper,
    runtimeHelper,
    agentModelResolver: modelRuntime.agentModelResolver,
    resolveExecutionChatConfig: executionChatConfigResolver,
    primaryAgentProfile,
    computerRuntime,
    browserRuntime,
    backgroundJobManager,
    gameTurnContext,
    dispose: () => {
      removeGameSessionDeleteListener()
      void contextHelper.disposeAllGameSessions()
      workspaceRuntime.workspaceAgentSignals.dispose()
      browserAutoSnapshotService.dispose()
      computerRuntime.dispose()
      browserRuntime.dispose()
      // 排空并关闭执行观测账本句柄（best-effort；每条 span 已 fsync 落盘，未关也不丢数据）。
      void executionSpanScopeFactory.close()
    },
  }
}

function buildBackgroundJobNotificationBody(job: {
  label: string
  result?: string
  error?: string
}): string {
  const detail = job.result?.trim() || job.error?.trim()
  if (!detail) return job.label
  return `${job.label}: ${detail}`
}

function notifyExecutionFinished(
  systemNotificationService: LooseOptional<Pick<SystemNotificationService, 'send'>>,
  execution: ExecutionRecord
): void {
  if (!systemNotificationService) return
  if (isScheduledTaskSessionId(execution.sourceSessionId)) return

  systemNotificationService.send(buildExecutionNotificationRequest(execution))
}

export { createExecutionRuntime }
