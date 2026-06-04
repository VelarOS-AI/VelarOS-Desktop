import { randomUUID } from 'node:crypto'

import type { ModelMessage } from 'ai'

import {
  type CodingContextCoordinator,
  extractLatestUserTextFromMessages,
  type QueryLoop,
  type SoloProfile,
  type SoloStreamLoop,
} from '@velaros/agent-runtime'
import { createOrchestratorRuntimeState } from '@velaros/agent-runtime'
import { DefaultExecutionWallClockDeadlineMs } from '@velaros/core/constants/subAgent'
import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import type { ChatPromptFeatureId } from '@velaros/core/types'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import type { ToolCategoryId } from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import type { ConfigService } from '../config/Service'
import type { DevWorkbenchDomainService } from '../execution/devWorkbench/Domain'
import type { ExecutionEventBus } from '../execution/Events'
import type { SystemDomainService } from '../system/domain/Service'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type {
  AgentConfig,
  SubAgentOptions,
  ToolBrowserRuntimeApi,
  ToolContext,
} from '../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../workspace/domain'

import { type ToolContextBuilder } from './context/ToolContext'
import { type ModelRuntime } from './ModelRuntime'
import {
  activateToolCategoriesForTurnIntent,
  AgentSurfaceRegistry,
} from './AgentSurfaceProfile'
import type {
  AgentRunnerComponents,
  AgentRunnerDomainServices,
  AgentRunnerInfrastructure,
} from './AgentRunnerTypes'
import { CodingSessionTracker } from './CodingSessionTracker'
import { type SubAgentDispatcher } from './SubAgentDispatcher'

const BrowserPromptFeatureId = 'browser' satisfies ChatPromptFeatureId

interface StreamSoloWorkerOptions {
  consumeGuidance?: () => Nullable<ModelMessage>
}

/**
 * 主进程侧的智能体宿主装配入口。
 *
 * 把运行时循环、工具注册表与桌面域服务组装成执行层和通信层可调用的门面；
 * 轮次推进、工具编排与历史写回由智能体运行时实现。
 *
 * 概念调用链：
 *   聊天服务与执行服务：通信、执行记录与生命周期
 *       ↓
 *   智能体宿主：持有依赖并转发到运行时循环
 *       ↓
 *   智能体运行时：负责模型轮次和流式执行
 */
class AgentRunner {
  /**
   * 跨模型轮次的会话级工具类别授权注册表。
   * key: sessionId，value: 用户已批准的工具类别集合。
   * 每次主 Agent 执行开始时注入到 CodingSessionTracker，结束后保存最新状态。
   * AgentRunner 实例与聊天服务同生命周期，重启应用后自动清除（不持久化）。
   */
  private readonly sessionApprovalRegistry = new Map<string, Set<ToolCategoryId>>()
  private readonly log = Log.tag('AgentRunner')

  // ─── 聚合依赖（展开保存，保持原有访问模式） ──────────────────────────────────
  /** 处理 maxSteps、模型配置等运行时参数。 */
  private readonly runtimeHelper: ModelRuntime
  /** 根据领域服务、权限和角色状态生成工具上下文。 */
  private readonly contextHelper: ToolContextBuilder
  /** 从消息里收集编码上下文信号，供子智能体 query 模式使用。 */
  private readonly codingContextCoordinator: CodingContextCoordinator
  /** 主 Agent 的流式大模型 + 工具循环。 */
  private readonly primaryAgentStreamLoop: SoloStreamLoop<ToolContext, ExecutionEventBus>
  /** 子 Agent 的非流式 query 循环。 */
  private readonly queryLoop: QueryLoop<ToolContext, ExecutionEventBus>
  /** 解析主 Agent 允许的工具、角色和提示词能力。 */
  private readonly primaryAgentProfile: SoloProfile
  /** 按需子智能体派发器。 */
  private readonly subAgentDispatcher: SubAgentDispatcher
  /** 记忆领域服务，注入给工具和上下文构建器。 */
  private readonly memoryDomainService: MemoryDomain
  /** 知识领域服务，注入给工具和上下文构建器。 */
  private readonly knowledgeDomainService: KnowledgeDomain
  /** 开发工作台领域服务，供相关工具控制目标进程。 */
  private readonly devWorkbenchDomainService: DevWorkbenchDomainService
  /** 系统领域服务，供工具访问项目发现、命令、端口、日志等能力。 */
  private readonly systemDomainService: SystemDomainService
  /** 会话/根目录/浏览器站点上下文管理。 */
  private readonly workspaceRootService: WorkspaceRootService
  /** 文件、命令、Git、代码索引等工作区领域能力。 */
  private readonly workspaceDomainService: WorkspaceDomainService
  /** 工作区内核实例注册表。 */
  private readonly workspaceKernelRegistry: WorkspaceKernelRegistry
  /** 工具使用的浏览器运行时 API。 */
  private readonly browserRuntime: ToolBrowserRuntimeApi
  /** 每次执行开始时读取系统/聊天配置。 */
  private readonly configService: ConfigService
  /** 生成 AI SDK 工具、查询工具描述和权限。 */
  private readonly toolRegistry: ToolRegistry

  constructor(
    components: AgentRunnerComponents,
    domainServices: AgentRunnerDomainServices,
    infrastructure: AgentRunnerInfrastructure
  ) {
    // 依赖按「运行组件 / 领域服务 / 基础设施」三组注入，见 AgentRunnerTypes。
    this.runtimeHelper = components.runtimeHelper
    this.contextHelper = components.contextHelper
    this.codingContextCoordinator = components.codingContextCoordinator
    this.primaryAgentStreamLoop = components.primaryAgentStreamLoop
    this.queryLoop = components.queryLoop
    this.primaryAgentProfile = components.primaryAgentProfile
    this.subAgentDispatcher = components.subAgentDispatcher
    this.memoryDomainService = domainServices.memoryDomainService
    this.knowledgeDomainService = domainServices.knowledgeDomainService
    this.devWorkbenchDomainService = domainServices.devWorkbenchDomainService
    this.systemDomainService = domainServices.systemDomainService
    this.workspaceRootService = domainServices.workspaceRootService
    this.workspaceDomainService = domainServices.workspaceDomainService
    this.workspaceKernelRegistry = domainServices.workspaceKernelRegistry
    this.browserRuntime = infrastructure.browserRuntime
    this.configService = infrastructure.configService
    this.toolRegistry = infrastructure.toolRegistry
  }

  // ─── 主智能体：流式模式 ──────────────────────────────────────────────────
  /** 兼容旧入口；当前主流式执行直接等价于单人工作线程流。 */
  public async stream(
    messages: ModelMessage[],
    config: AgentConfig,
    events: ExecutionEventBus,
    options: StreamSoloWorkerOptions = {}
  ): Promise<void> {
    return this.streamSoloWorker(messages, config, events, options)
  }

  /** 创建单人工作线程的执行参数快照，然后进入单人循环。 */
  public async streamSoloWorker(
    messages: ModelMessage[],
    config: AgentConfig,
    events: ExecutionEventBus,
    options: StreamSoloWorkerOptions = {}
  ): Promise<void> {
    // TODO[主链路-23]: AgentRunner 收到执行参数后先冻结系统配置和 sessionId，再进入主 Agent 循环。
    const systemConfig = this.configService.systemConfig
    // 外层执行服务会传入 abortController；没有时创建本地 controller 兜底。
    const abortController = config.abortController ?? new AbortController()
    // sessionId 决定工作区根、浏览器站点、工具上下文等会话状态。
    const sessionId = config.sessionId ?? `window:${config.windowId ?? 0}`
    return this.streamPrimaryAgent(
      messages,
      config,
      systemConfig,
      abortController,
      sessionId,
      events,
      options
    )
  }

  // ─── 主 Agent：统一全能力工作线程 ────────────────────────────────────────

  private async streamPrimaryAgent(
    messages: ModelMessage[],
    config: AgentConfig,
    systemConfig: ConfigService['systemConfig'],
    abortController: AbortController,
    sessionId: string,
    events: ExecutionEventBus,
    options: StreamSoloWorkerOptions
  ): Promise<void> {
    // TODO[主链路-24]: 主 Agent 先建立 session 上下文、角色/工具能力和工具上下文，然后把 history 交给 SoloStreamLoop。
    return this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const browserModeActive = this.workspaceRootService.isBrowserModeActive(sessionId)
      // promptFeatures 会打开额外工具类别；运行态事实（如浏览器模式）在这里统一补齐。
      const requestedPromptFeatures = this.resolveRuntimePromptFeatures({
        promptFeatures: config.promptFeatures,
        browserModeActive,
      })
      const hasProjectWorkspace =
        this.workspaceRootService.hasActiveProjectRoot(sessionId) && !browserModeActive
      const thinkingDepth = config.thinkingDepth ?? systemConfig.thinkingDepth
      const tinyRunProfileRequested = config.runProfile === 'tiny'
      const surfaceProfile = AgentSurfaceRegistry.resolve({
        agentSurfaceId: config.agentSurfaceId,
        developerContext: config.developerContext,
      })
      // 编码会话追踪器记录本次执行中启用过的工具类别和编码上下文信号。
      // 恢复跨轮次的工具类别授权状态，避免用户每次发消息都要重新批准。
      const approvalRegistryKey = `${surfaceProfile.id}:${sessionId}`
      const previousApprovedCategories = this.sessionApprovalRegistry.get(approvalRegistryKey)
      const surfaceRunPolicy = AgentSurfaceRegistry.deriveRunPolicy({
        profile: surfaceProfile,
        hasProjectWorkspace,
        promptFeatures: requestedPromptFeatures,
        previousApprovedCategories: previousApprovedCategories
          ? [...previousApprovedCategories]
          : [],
        autoMemoryEnabled: config.autoMemoryEnabled ?? true,
        thinkingDepth,
      })
      const initialActiveToolCategories = activateToolCategoriesForTurnIntent({
        activeCategories: surfaceRunPolicy.initialActiveToolCategories,
        enabledCategories: surfaceRunPolicy.initialToolCategories,
        userText: extractLatestUserTextFromMessages(messages) ?? '',
      })
      const codingSession = new CodingSessionTracker(
        surfaceRunPolicy.initialToolCategories,
        surfaceRunPolicy.initialPromptFeatures,
        surfaceRunPolicy.restoredApprovedCategories,
        undefined,
        {
          allowedToolCategories: surfaceRunPolicy.allowedToolCategories,
          memoryAutonomyEnabled: surfaceRunPolicy.memoryAutonomyEnabled,
          thinkingDepth,
          toolSurfaceProfile: config.toolSurfaceProfile,
          runProfile: config.runProfile,
          activeToolCategories: initialActiveToolCategories,
        }
      )
      const orchestrator =
        config.orchestratorMode === 'on'
          ? createOrchestratorRuntimeState({
              mode: 'on',
              phase: 'Discovery',
              phaseRunId: `solo:${sessionId}:${randomUUID()}`,
              workUnitId: 'solo-work-unit-1',
            })
          : undefined
      // 角色配置解析决定主 Agent 允许暴露给模型的工具和角色提示。
      const resolution = this.primaryAgentProfile.resolve({
        browserModeActive,
        knownToolNames: this.toolRegistry.names,
        hasWorkspaceRoot: hasProjectWorkspace,
        selectedSkillIds: config.selectedSkillIds,
      })
      // 工具上下文是工具执行时拿到的「能力包」，包含权限、领域服务、浏览器和执行 API。
      const dispatchConfig: AgentConfig = {
        ...config,
        sessionId,
        agentSurfaceId: surfaceProfile.id,
        abortController,
        execution: config.execution,
      }
      const toolContext = this.contextHelper.buildToolContext({
        abortController,
        config: { ...config, sessionId, agentSurfaceId: surfaceProfile.id },
        codingSession,
        roleState: {
          getAllowedToolNames: () => resolution.allowedTools,
          getEnabledToolCategories: () => resolution.enabledToolCategories,
          getResolution: () => resolution,
        },
        disabledToolNames: systemConfig.disabledToolNames,
        memoryDomainService: this.memoryDomainService,
        knowledgeDomainService: this.knowledgeDomainService,
        devWorkbenchDomainService: this.devWorkbenchDomainService,
        systemDomainService: this.systemDomainService,
        workspaceRootService: this.workspaceRootService,
        workspaceDomainService: this.workspaceDomainService,
        workspaceKernelRegistry: this.workspaceKernelRegistry,
        browserRuntime: this.browserRuntime,
        execution: config.execution,
        orchestrator,
        query: async (task, opts) => this.query(task, toolContext, opts),
        dispatchSubAgent: async (input) =>
          this.subAgentDispatcher.dispatch({
            input,
            parentCtx: toolContext,
            events,
            config: dispatchConfig,
          }),
      })
      // 把工具上下文注入追踪器，让提醒调度器可以按工具注册表派生当前可见工具名，
      // 而不是回退到静态 ToolCategoryToolNames（详见 docs/modules/agent-reminders.md）。
      codingSession.attachToolContext(toolContext)
      const contextStartedAt = Date.now()
      events.emitState(ChatRuntimeEvents.phase('collecting-context'))
      this.log.info('智能体上下文收集开始', {
        sessionId,
        agentSurfaceId: surfaceProfile.id,
        hasProjectWorkspace,
      })
      const shouldCollectCodingContext =
        !tinyRunProfileRequested && surfaceRunPolicy.shouldCollectCodingContext
      const codingSignals = shouldCollectCodingContext
        ? await this.codingContextCoordinator.collectSignals(messages, {
            developerContext: config.developerContext,
            thinkingDepth: config.thinkingDepth ?? systemConfig.thinkingDepth,
          })
        : null
      this.log.info('智能体上下文收集结束', {
        sessionId,
        agentSurfaceId: surfaceProfile.id,
        hasProjectWorkspace,
        hasCodingSignals: !!codingSignals,
        durationMs: Date.now() - contextStartedAt,
      })
      // 循环会向 history 追加 assistant/tool 结果；复制数组避免修改调用方消息对象。
      const history: ModelMessage[] = [...messages]
      // 删除 maxSteps 后，主循环唯一的自动兜底：整次执行的墙钟超时。
      // 超时即中止，与手动停止走同一条链路（子智能体也随之取消）。
      const executionDeadline = setTimeout(() => {
        if (!abortController.signal.aborted) {
          this.log.warn('执行墙钟超时已到达', {
            sessionId,
            deadlineMs: DefaultExecutionWallClockDeadlineMs,
          })
          abortController.abort()
        }
      }, DefaultExecutionWallClockDeadlineMs)
      executionDeadline.unref?.()
      try {
        // TODO[主链路-25]: loop.execute 内部每一次 for turn 都代表「一轮模型调用」：构提示词 -> 调 streamText -> 消费文本/工具 -> 写回 history。
        const loopResult = await this.primaryAgentStreamLoop.execute({
          history,
          config,
          chatConfig: this.configService.chatConfig,
          systemConfig,
          abortController,
          toolContext,
          resolution,
          codingSignals,
          events,
          consumeGuidance: options.consumeGuidance,
        })

        // 执行结束后（无论完成/中断/出错）将最新授权状态存回注册表，供下次轮次恢复。
        const approvedNow = codingSession.getSessionApprovedToolCategories()
        if (!approvedNow.isEmpty) {
          this.sessionApprovalRegistry.set(
            approvalRegistryKey,
            new Set<ToolCategoryId>(approvedNow)
          )
        }

        if (loopResult.status === 'completed') {
          // 循环正常结束后补发 done，执行服务会据此完成 execution。
          events.emitRuntime(ChatRuntimeEvents.done())
        }
      } finally {
        clearTimeout(executionDeadline)
        // 释放本次执行的子智能体派发计数，避免 dispatchCountByExecution 无界增长。
        this.subAgentDispatcher.clearExecution(config.execution?.executionId ?? sessionId)
      }
    })
  }

  private resolveRuntimePromptFeatures(args: {
    promptFeatures?: readonly ChatPromptFeatureId[]
    browserModeActive: boolean
  }): ChatPromptFeatureId[] {
    const runtimePromptFeatures: ChatPromptFeatureId[] = args.browserModeActive
      ? [BrowserPromptFeatureId]
      : []

    return normalizePromptFeatures([...(args.promptFeatures ?? []), ...runtimePromptFeatures])
  }

  // ─── 子智能体：query 模式（ctx.query 调用） ─────────────────────────────────

  /**
   * 子智能体复用主智能体同一套循环，但以 generate 模式运行（不推流式事件）。
   * 返回最终文本结果，由工具作为 tool_result 返回给上层 LLM。
   *
   * 主智能体的 abortSignal 透传，主线程被取消子智能体自动取消。
   *
   * 上下文隔离：在进入子循环前，为子智能体派生独立的编码会话追踪器，
   * 使并发子智能体之间、以及子与主之间的编辑/验证/去重/审批等易变运行态互不串味。
   * 工作区文件等持久副作用仍由共享服务与 WriteLeaseCoordinator 协调。
   */
  public async query(
    task: string,
    parentCtx: ToolContext,
    opts: SubAgentOptions = {}
  ): Promise<string> {
    const systemConfig = this.configService.systemConfig
    // 生产环境编码会话恒为真实编码会话追踪器，必走派生隔离；
    // 仅极简测试替身可能未实现 forkForSubAgent，此时回退为共享（不影响生产隔离）。
    const subAgentParentCtx: ToolContext = {
      ...parentCtx,
      codingSession: parentCtx.codingSession.forkForSubAgent?.() ?? parentCtx.codingSession,
    }

    // 子智能体不直接向渲染进程推流，最终文本作为父工具调用的结果返回。
    return this.queryLoop.execute({
      task,
      opts,
      parentCtx: subAgentParentCtx,
      chatConfig: this.configService.chatConfig,
      systemConfig,
      collectCodingContextSignals: (messages) =>
        this.codingContextCoordinator.collectSignals(messages, {
          developerContext: subAgentParentCtx.developerContext,
          thinkingDepth: opts.runtimeOverride?.thinkingDepth ?? systemConfig.thinkingDepth,
        }),
    })
  }
}

export { AgentRunner }
