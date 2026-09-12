// Desktop 执行装配：提供模型、工具、角色、权限策略与持久化端口，
// 由 Platform 工厂统一构造主/子 Agent 执行栈并维护内部接线。
// promptRegistry 由宿主持有以接收 Mod 的提示词贡献；治理注册表、limits 与 seams
// 只注入一次，由执行栈在主/子回合之间保持一致。
import { BrowserAutoSnapshotService } from '@mods/browser/main/BrowserSnapshot'
import { BrowserUserScriptService } from '@mods/browser/main/BrowserUserScriptService'
import { selectBrowserWebAuthnAccount } from '@mods/browser/main/security/BrowserWebAuthnAccountSelection'
import {
  normalizeWorkspaceRelativePath,
  ProjectKernelExternalTouchCooldownMs,
} from '@mods/project/main/domain/signals'
import type { SystemNotificationService } from '@mods/system/main/notifications/SystemNotificationService'
import type { TurnContextAppendHub } from '@velaros-ai/agent'
import {
  type AgentModSeamDispatcher,
  type AgentModSurfaceSnapshot,
  AgentSkillRepository,
  type ChatContextRetrievalService,
  type ContextGovernanceSessionRegistry,
  createAgentExecutionStack,
  createBuiltInPromptRegistry,
  ExecutionService,
  FileSkillProvider,
  KernelBackgroundJobManager,
  LedgerExecutionSpanScopeFactory,
  PrimaryAgentProfile,
  resolveAgentExecutionLimits,
  type RunnerToolContextBuilder,
  SoloExecutionService,
  SubAgentDispatcher,
  SubAgentGuidanceRelayRegistry,
  TeamModelRouter,
  WriteLeaseCoordinator,
} from '@velaros-ai/agent'
import type { ChatPromptFeatureId, ExecutionRecord } from '@velaros-ai/agent/protocol'
import { ElectronBrowserRuntime } from '@velaros-ai/browser/runtime'
import { ComputerSidecarManager } from '@velaros-ai/computer/runtime'
import type { ModelRuntimeComposition } from '@velaros-ai/model/node'
import { BrowserWindow, dialog } from 'electron'

import {
  type CloudAccountSnapshot,
  type DesktopBrowserSiteChangedEvent,
  type DesktopBrowserViewportChangedEvent,
  type DesktopProjectRootsChangedEvent,
} from '@velaros/ipc'
import { isScheduledTaskSessionId } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { cloudSessionAccess } from '../account/CloudSessionAccess'
import { AgentRoleEngine } from '../agent/AgentRoleEngine'
import { createDesktopContextDistiller } from '../agent/context/ContextDistillerWiring'
import { ToolContextBuilder } from '../agent/context/ToolContext'
import { customAgentFileStore } from '../agent/custom-agents/CustomAgentFileStore'
import type { ToolFeedbackApi } from '../feedback/FeedbackContextTypes'
import {
  createDesktopAgentCapabilityPorts,
  createDesktopTeamModelRoutingPort,
  DesktopAgentSurfaceProfileProvider,
} from '../agent/DesktopAgentRuntimePolicy'
import { DesktopPromptFeaturePolicy } from '../agent/PromptFeaturePolicy'
import {
  bundledSkillProvider,
  DesktopSkillRoleIds,
  modSkillProvider,
  skillFileStore,
} from '../agent/skills'
import { desktopSubAgentTypeProvider, modSubAgentTypeProvider } from '../agent/sub-agents'
import { SubAgentGuidanceRelayService } from '../agent/SubAgentGuidanceRelayService'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  ResolvedMemoryRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from '../bootstrap/RuntimeTypes'
import type { ConfigService } from '../config/Service'
import type { DesktopSpaceSessions } from '../desktop/DesktopSpaceSessions'
import { readAgentExecutionLimitOverrides } from '../EnvSchema'
import { typedIpc } from '../ipc/TypedIpc'
import { createExecutionChatConfigResolver } from '../model/ExecutionChatConfig'
import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../security/RendererIpcAdmission'
import { defaultRendererPermissionRequestGateway } from '../security/RendererPermissionRequestGateway'
import type { ActiveContextStore } from '../storage/chat/ActiveContextStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import { DesktopKernelBackgroundJobOutputStore } from '../storage/chat/KernelBackgroundJobOutputStore'
import { storagePathService } from '../storage/core/PathService'
import {
  getToolCategoryId,
  getToolNamesForCategories,
  ToolCategoryToolNames,
} from '../tools/ToolCollections'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ToolContext } from '../tools/ToolTypes'

import { buildExecutionNotificationRequest } from './NotificationPresentation'

const KernelBackgroundJobStalledAfterMs = 120_000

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
  contextGovernanceSessions: ContextGovernanceSessionRegistry,
  turnContextAppendHub: TurnContextAppendHub,
  modelRuntime: ModelRuntimeComposition,
  feedbackApi: ToolFeedbackApi,
  systemNotificationService?: Pick<SystemNotificationService, 'send'>,
  /**
   * Agent mod 拦截 seam 派发器（机制②）。
   *
   * 缺省不注入时全链 no-op，上下文组装与会话生命周期逐字节不变。
   */
  agentModSeams?: AgentModSeamDispatcher,
  getAgentModSurface: () => Nullable<AgentModSurfaceSnapshot> = () => null,
  isPromptFeatureAvailable: (feature: ChatPromptFeatureId) => boolean = () => false,
  /** 当前账户快照：托管厂商（Velar / Velar Dev）供子 Agent 选用的模型目录只在这里。 */
  readCloudAccountSnapshot: () => Nullable<CloudAccountSnapshot> = () => null
): ExecutionRuntime {
  const executionLimits = resolveAgentExecutionLimits(readAgentExecutionLimitOverrides())
  // 提示词段注册表显式持有（等价于 ContextBuilder 的默认注册表），供 mod 装载后追加声明段。
  const promptRegistry = createBuiltInPromptRegistry()
  // 技能库一个、来源三条。装配序即重名裁决：技能库「后注册者覆盖先注册者」，因此这个顺序读作
  //   用户手写文件 > mod（含技能市场装来的） > 随包内置
  // 判据是意图的显式程度：手写 > 显式安装 > 缺省随包。随包内置排最前 = 谁都能覆盖它，
  // 技能市场因此顺带成了随包技能的升级通道（装一份同 id 的新版就压过旧副本）。
  // 三来源的完整判决写在 agent/skills/BundledSkillProvider.ts 的类注释里；IPC 列表按同序去重。
  const skillRepository = new AgentSkillRepository([
    bundledSkillProvider,
    modSkillProvider,
    new FileSkillProvider(skillFileStore, DesktopSkillRoleIds),
  ])
  const contextHelper = new ToolContextBuilder(
    toolRegistry,
    activeContextStore,
    chatPayloadStore,
    contextRetrievalService,
    skillRepository,
    feedbackApi
  )
  const removeSessionDeleteListener = desktopSpaceSessions.addDeleteListener(async (sessionId) => {
    // 会话没了，它的治理账本也没有存在意义：整本账本持有全部 ModelMessage 引用，不显式失效
    // 就要等 128 个会话的 LRU 才被挤掉；同一 id 万一被复用，转交卡还会拿上一段对话的信号
    // 误布防（审计 U16）。失效是幂等的，删除路径上多调一次没有代价。
    executionStack.clearSession(sessionId)
    // 检索索引与治理账本同处境：缓存判据只有源指纹，同一 id 被复用（或目录被恢复到旧 mtime）
    // 时进程内会继续供上一段对话的索引，且 LRU 槽位让它活很久（审计 R8）。两个一起清。
    contextRetrievalService.invalidateSession(sessionId)
  })
  // 通知服务单一注入点：随参数进来就地 attach，装配方不再额外调用 setter（收掉双注入）。
  if (systemNotificationService) {
    contextHelper.attachSystemNotificationService(systemNotificationService)
  }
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
  const roleEngine = new AgentRoleEngine(skillRepository)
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
  let systemPointerAvailability = { available: false, checkedAt: 0 }
  const browserRuntime = new ElectronBrowserRuntime(
    {
      systemPointerDriver: {
        move: async ({ x, y, durationMs }) => {
          const now = Date.now()
          if (now - systemPointerAvailability.checkedAt >= 10_000) {
            const availability = await computerRuntime.ensureAvailable()
            systemPointerAvailability = { available: availability.available, checkedAt: now }
          }
          if (!systemPointerAvailability.available) return false

          try {
            await computerRuntime.mouseMove(x, y, { durationMs })
            return true
          } catch {
            // arch-guard:silent-catch-ok 浏览器动作继续使用合成输入和统一兜底光标。
            systemPointerAvailability = { available: false, checkedAt: Date.now() }
            return false
          }
        },
      },
    },
    turnContextAppendHub
  )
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
  // 站点上下文 → renderer 的**唯一**广播点。
  //
  // 以前只有「页面自己导航过来」这一路（下面的 onSessionSiteChange）记得广播，而 agent 的
  // `browser:enter_site` 直接写 workspaceRootService 就返回成功——renderer 收不到通知，
  // `hasBrowserContext` 恒假，内嵌 WebView 永不挂载，之后每个浏览器工具都在 `waitForSession`
  // 上 5 秒超时。挂到 service 的变更通知上之后，**所有**入口（agent 工具 / renderer IPC /
  // 外部 agent 端口 / 运行时回调）自动同一条路，不再依赖各调用点自觉。
  workspaceRuntime.workspaceRootService.addBrowserSiteListener(
    ({ sessionId, navigationHistory }) => {
      emitBrowserSiteChanged({
        sessionId,
        overview: desktopSpaceSessions.getOverview(sessionId),
        navigationHistory,
      })
    }
  )
  browserRuntime.setOptions({
    onSessionSiteChange: (sessionId, url, navigationHistory) => {
      // 广播由上面的监听器统一发出；这里只负责把导航历史一并带过去。
      workspaceRuntime.workspaceRootService.enterBrowserSiteContext(sessionId, url, {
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
      // clearBrowserSiteContext 自己会广播（见上面的监听器）。
      workspaceRuntime.workspaceRootService.clearBrowserSiteContext(sessionId)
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
  const listCustomSubAgents = () => [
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
  ]
  const modelRouter = new TeamModelRouter(
    createDesktopTeamModelRoutingPort(modelRuntime, readCloudAccountSnapshot)
  )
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
        systemPromptAppend: '',
      }
    },
    get systemConfig() {
      const systemConfig = configService.systemConfig
      return {
        thinkingDepth: systemConfig.thinkingDepth,
        disabledToolNames: systemConfig.disabledToolNames,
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
    outputStore: new DesktopKernelBackgroundJobOutputStore(),
    turnContextAppendHub,
    onTerminal: (job) => {
      if (!systemNotificationService) return
      systemNotificationService.send({
        source: 'background-execution',
        title:
          job.status === 'completed'
            ? 'Background task completed'
            : 'Background task needs attention',
        // 系统通知只报控制面事实；完整结果留在私有 artifact，由主 Agent 按 jobId 主动读取。
        body: job.label,
        urgency: job.status === 'completed' ? 'normal' : 'attention',
      })
    },
  })
  const desktopAgentCapabilityPorts = createDesktopAgentCapabilityPorts(getAgentModSurface)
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
        isSessionMemoryReadAllowed: memoryRuntime.isSessionMemoryReadAllowed,
        isSessionMemoryWriteAllowed: memoryRuntime.isSessionMemoryWriteAllowed,
        knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
        systemDomainService: systemRuntime.systemDomainService,
        workspaceRootService: workspaceRuntime.workspaceRootService,
        workspaceDomainService: workspaceRuntime.workspaceDomainService,
        workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
        browserRuntime,
        computerRuntime,
        isPromptFeatureAvailable,
      } as Parameters<ToolContextBuilder['buildToolContext']>[0]),
  }
  const executionStack = createAgentExecutionStack<ToolContext>({
    model: modelRuntime.agentModelRuntime,
    toolRegistry,
    governanceSessions: contextGovernanceSessions,
    promptRegistry,
    promptFeaturePolicy: DesktopPromptFeaturePolicy,
    listCustomSubAgents,
    spanScopeFactory: executionSpanScopeFactory,
    executionLimitOverrides: executionLimits,
    seams: agentModSeams,
    query: { roleEngine, getToolNamesForCategories },
  })
  const agentRunner = executionStack.createRunner({
    contextHelper: runnerContextHelper,
    primaryAgentProfile,
    subAgentDispatcher,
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
    capabilityPorts: desktopAgentCapabilityPorts,
    configService: agentRuntimeConfigService,
    codingSessionPolicy: {
      toolCategoryToolNames: ToolCategoryToolNames,
      externalTouchCooldownMs: ProjectKernelExternalTouchCooldownMs,
      normalizeResourceId: normalizeWorkspaceRelativePath,
    },
    surfaceProfileProvider: new DesktopAgentSurfaceProfileProvider(),
  })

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
  const removeApprovalDeleteListener = desktopSpaceSessions.addDeleteListener((sessionId) => {
    agentRunner.clearTaskApprovals(sessionId)
    // 子 Agent 线程按父会话保留（跨轮可用 thread_id 续跑）；会话删了，保留的线程一并丢掉。
    subAgentDispatcher.releaseParentSession(sessionId)
  })
  const soloExecutionService = new SoloExecutionService(executionService, agentRunner)

  return {
    taskApprovals: agentRunner,
    executionService,
    soloExecutionService,
    executionSpanScopeFactory,
    promptRegistry,
    subAgentDispatcher,
    writeLeaseCoordinator,
    contextHelper,
    agentModelResolver: modelRuntime.agentModelResolver,
    resolveExecutionChatConfig: executionChatConfigResolver,
    primaryAgentProfile,
    computerRuntime,
    browserRuntime,
    backgroundJobManager,
    dispose: () => {
      removeSessionDeleteListener()
      removeApprovalDeleteListener()
      workspaceRuntime.workspaceAgentSignals.dispose()
      browserAutoSnapshotService.dispose()
      computerRuntime.dispose()
      browserRuntime.dispose()
      // 排空并关闭执行观测账本句柄（best-effort；每条 span 已 fsync 落盘，未关也不丢数据）。
      void executionSpanScopeFactory.close()
    },
  }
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
