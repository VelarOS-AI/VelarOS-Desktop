import { randomUUID } from 'node:crypto'

import type { ModelMessage } from 'ai'

import {
  type CodingContextCoordinator,
  type QueryLoop,
  type SoloProfile,
  type SoloStreamLoop,
} from '@velaros/agent-runtime'
import {
  AllToolCategories,
  DefaultEnabledToolCategories,
  WorkspaceBundleMemberIds,
} from '@velaros/agent-runtime'
import { createOrchestratorRuntimeState } from '@velaros/agent-runtime'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import {
  getToolCategoriesForPromptFeatures,
  normalizePromptFeatures,
} from '@shared/constants/promptFeatures'
import { AppError } from '@shared/error'
import type { ToolCategoryId } from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import type { ConfigService } from '../config/Service'
import type { ExecutionEventBus } from '../execution/Events'
import type { SelfIterationDomainService } from '../selfIteration/Domain'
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
import { type ModelRuntime } from './runtime/ModelRuntime'
import type {
  AgentRunnerComponents,
  AgentRunnerDomainServices,
  AgentRunnerInfrastructure,
} from './AgentRunnerTypes'
import { CodingSessionTracker } from './CodingSessionTracker'

/**
 * AgentRunner — Agent Loop 执行引擎
 *
 * 设计来源：Claude Code query.ts queryLoop + StreamingToolExecutor
 *
 * 架构分层：
 *   ChatService     — IPC 桥接，协议转换
 *       ↓
 *   AgentRunner     — Agent Loop（while 主循环，turn 状态管理）
 *       ↓
 *   ToolExecutor    — 工具并发编排（流入即执行，sibling cancel）
 *       ↓
 *   ToolRegistry    — 工具查找 + 权限过滤
 *
 * Loop 不变式：
 *   每次迭代 = 一次 LLM 调用。
 *   如果 LLM 产生了 tool_call → 执行工具 → 把结果追加到历史 → 继续下一轮。
 *   如果 LLM 没有 tool_call → 循环结束。
 *   超过 maxSteps → 发 max-steps-reached 事件并终止。
 */
class AgentRunner {
  /**
   * 跨 turn 的会话级工具类别授权注册表。
   * key: sessionId，value: 用户已批准的工具类别集合。
   * 每次 streamSoloMode 开始时注入到 CodingSessionTracker，结束后保存最新状态。
   * AgentRunner 实例与 ChatService 同生命周期，重启应用后自动清除（不持久化）。
   */
  private readonly sessionApprovalRegistry = new Map<string, Set<ToolCategoryId>>()
  private readonly log = Log.tag('AgentRunner')

  // ─── 聚合依赖（展开保存，保持原有访问模式） ──────────────────────────────────
  /** 处理 maxSteps、模型配置等运行时参数。 */
  private readonly runtimeHelper: ModelRuntime
  /** 根据领域服务、权限和角色状态生成 ToolContext。 */
  private readonly contextHelper: ToolContextBuilder
  /** 从消息里收集代码上下文信号，供子 Agent query 模式使用。 */
  private readonly codingContextCoordinator: CodingContextCoordinator
  /** Solo 模式的流式 LLM + tool 循环。 */
  private readonly soloModeStreamLoop: SoloStreamLoop
  /** Team 模式子 Agent 的非流式 query 循环。 */
  private readonly queryLoop: QueryLoop
  /** 解析 solo 模式下允许的工具、角色和提示词能力。 */
  private readonly soloModeProfile: SoloProfile
  /** 记忆领域服务，注入给工具和上下文构建器。 */
  private readonly memoryDomainService: MemoryDomain
  /** 知识领域服务，注入给工具和上下文构建器。 */
  private readonly knowledgeDomainService: KnowledgeDomain
  /** 自迭代领域服务，供相关工具控制 target 进程。 */
  private readonly selfIterationDomainService: SelfIterationDomainService
  /** 系统领域服务，供工具访问项目发现、命令、端口、日志等能力。 */
  private readonly systemDomainService: SystemDomainService
  /** session/root/browser site 上下文管理。 */
  private readonly workspaceRootService: WorkspaceRootService
  /** 文件、命令、Git、代码索引等工作区领域能力。 */
  private readonly workspaceDomainService: WorkspaceDomainService
  /** @velaros/workspace kernel 实例注册表。 */
  private readonly workspaceKernelRegistry: WorkspaceKernelRegistry
  /** 工具使用的浏览器 runtime API。 */
  private readonly browserRuntime: ToolBrowserRuntimeApi
  /** 每次执行开始时读取系统/聊天配置。 */
  private readonly configService: ConfigService
  /** 生成 AI SDK tools、查询工具描述和权限。 */
  private readonly toolRegistry: ToolRegistry

  constructor(
    components: AgentRunnerComponents,
    domainServices: AgentRunnerDomainServices,
    infrastructure: AgentRunnerInfrastructure
  ) {
    this.runtimeHelper = components.runtimeHelper
    this.contextHelper = components.contextHelper
    this.codingContextCoordinator = components.codingContextCoordinator
    this.soloModeStreamLoop = components.soloModeStreamLoop
    this.queryLoop = components.queryLoop
    this.soloModeProfile = components.soloModeProfile
    this.memoryDomainService = domainServices.memoryDomainService
    this.knowledgeDomainService = domainServices.knowledgeDomainService
    this.selfIterationDomainService = domainServices.selfIterationDomainService
    this.systemDomainService = domainServices.systemDomainService
    this.workspaceRootService = domainServices.workspaceRootService
    this.workspaceDomainService = domainServices.workspaceDomainService
    this.workspaceKernelRegistry = domainServices.workspaceKernelRegistry
    this.browserRuntime = infrastructure.browserRuntime
    this.configService = infrastructure.configService
    this.toolRegistry = infrastructure.toolRegistry
  }

  // ─── 主 Agent：stream 模式 ──────────────────────────────────────────────────
  /** 兼容旧入口；当前主 Agent stream 直接等价于 solo worker stream。 */
  async stream(
    messages: ModelMessage[],
    config: AgentConfig,
    events: ExecutionEventBus
  ): Promise<void> {
    return this.streamSoloWorker(messages, config, events)
  }

  /** 创建 solo worker 的执行参数快照，然后进入真正的 solo loop。 */
  async streamSoloWorker(
    messages: ModelMessage[],
    config: AgentConfig,
    events: ExecutionEventBus
  ): Promise<void> {
    // TODO[主链路-23]: AgentRunner 收到执行参数后先冻结系统配置、maxSteps 和 sessionId，再进入 solo 模式循环。
    const systemConfig = this.configService.systemConfig
    // 外层 ExecutionService 会传 abortController；没有时创建本地 controller 兜底。
    const abortController = config.abortController ?? new AbortController()
    const maxSteps = this.runtimeHelper.getMaxSteps(config)
    // sessionId 决定 workspace root、browser site、工具上下文等会话状态。
    const sessionId = config.sessionId ?? `window:${config.windowId ?? 0}`
    return this.streamSoloMode(
      messages,
      config,
      systemConfig,
      abortController,
      maxSteps,
      sessionId,
      events
    )
  }

  // ─── Solo 模式：统一全能力 worker ─────────────────────────────────────────

  private async streamSoloMode(
    messages: ModelMessage[],
    config: AgentConfig,
    systemConfig: ConfigService['systemConfig'],
    abortController: AbortController,
    maxSteps: number,
    sessionId: string,
    events: ExecutionEventBus
  ): Promise<void> {
    // TODO[主链路-24]: solo 模式先建立 session 上下文、角色/工具能力和 ToolContext，然后把 history 交给 SoloStreamLoop。
    return this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      // promptFeatures 会打开额外工具类别，例如 browser/workspace/office 等能力。
      const initialPromptFeatures = normalizePromptFeatures(config.promptFeatures ?? [])
      const autoApproveEnabled = systemConfig.permissions.allowFullAccess
      const hasProjectWorkspace =
        this.workspaceRootService.hasActiveProjectRoot(sessionId) &&
        !this.workspaceRootService.isBrowserModeActive(sessionId)
      // CodingSessionTracker 记录本次执行中启用过的工具类别和代码上下文信号。
      // 恢复跨 turn 的工具类别授权状态，避免用户每次发消息都要重新批准。
      const previousApprovedCategories = this.sessionApprovalRegistry.get(sessionId)
      const restoredApprovedCategories = previousApprovedCategories
        ? [...previousApprovedCategories]
        : []
      const initialToolCategories = [
        ...new Set([
          ...DefaultEnabledToolCategories,
          ...(hasProjectWorkspace ? WorkspaceBundleMemberIds : []),
          ...(config.developerContext === 'memory-manager'
            ? (['memory', 'knowledge'] as const)
            : []),
          ...getToolCategoriesForPromptFeatures(initialPromptFeatures),
          // 跨 turn 恢复已授权的类别，避免每次发消息都重新询问。
          ...restoredApprovedCategories,
        ]),
      ]
      // 全局自动批准开启时，把所有 requiresExplicitEnable 类别标记为「本次新增 auto-approve」。
      // 已在上一轮恢复过的类别不重复生成 notice（用户已见过一次卡片了）。
      const freshAutoApprovedCategories = autoApproveEnabled
        ? AllToolCategories.filter((cat) => !restoredApprovedCategories.includes(cat))
        : []
      const codingSession = new CodingSessionTracker(
        initialToolCategories,
        initialPromptFeatures,
        restoredApprovedCategories,
        freshAutoApprovedCategories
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
      // profile resolution 决定 solo 模式允许暴露给模型的工具和角色提示。
      const resolution = this.soloModeProfile.resolve({
        browserModeActive: this.workspaceRootService.isBrowserModeActive(sessionId),
        knownToolNames: this.toolRegistry.names,
        hasWorkspaceRoot: hasProjectWorkspace,
        selectedSkillIds: config.selectedSkillIds,
      })
      // ToolContext 是工具执行时拿到的“能力包”，包含权限、领域服务、浏览器和执行 API。
      const toolContext = this.contextHelper.buildToolContext({
        abortController,
        config: { ...config, sessionId },
        permissions: systemConfig.permissions,
        codingSession,
        roleState: {
          getAllowedToolNames: () => resolution.allowedTools,
          getEnabledToolCategories: () => resolution.enabledToolCategories,
          getResolution: () => resolution,
        },
        disabledToolNames: systemConfig.disabledToolNames,
        memoryDomainService: this.memoryDomainService,
        knowledgeDomainService: this.knowledgeDomainService,
        selfIterationDomainService: this.selfIterationDomainService,
        systemDomainService: this.systemDomainService,
        workspaceRootService: this.workspaceRootService,
        workspaceDomainService: this.workspaceDomainService,
        workspaceKernelRegistry: this.workspaceKernelRegistry,
        browserRuntime: this.browserRuntime,
        execution: config.execution ?? null,
        orchestrator,
        query: async () => {
          // Solo 模式不允许模型通过 ctx.query 再拉起子 Agent，避免单 Agent 模式偷偷变 team。
          throw new AppError('VALIDATION', 'Solo 模式不支持子代理委派。')
        },
      })
      // 把 ToolContext 注入 tracker，让 reminder 调度器可以按 ToolRegistry 派生当前可见工具名，
      // 而不是回退到静态 ToolCategoryToolNames（详见 docs/modules/agent-reminders.md）。
      codingSession.attachToolContext(toolContext)
      const codingSignals = hasProjectWorkspace
        ? await this.codingContextCoordinator.collectSignals(messages)
        : null
      // loop 会向 history 追加 assistant/tool 结果；复制数组避免修改调用方消息对象。
      const history: ModelMessage[] = [...messages]
      // TODO[主链路-25]: loop.execute 内部每一次 for turn 都代表“一轮模型调用”：构 prompt -> 调 streamText -> 消费文本/工具 -> 写回 history。
      const loopResult = await this.soloModeStreamLoop.execute({
        history,
        config,
        chatConfig: this.configService.chatConfig,
        systemConfig,
        abortController,
        maxSteps,
        toolContext,
        resolution,
        codingSignals,
        events,
      })

      // 执行结束后（无论完成/中断/出错）将最新授权状态存回 registry，供下次 turn 恢复。
      const approvedNow = codingSession.getSessionApprovedToolCategories()
      if (approvedNow.length > 0) {
        this.sessionApprovalRegistry.set(sessionId, new Set<ToolCategoryId>(approvedNow))
      }

      if (loopResult.status === 'completed') {
        if (hasProjectWorkspace && systemConfig.memory.autoMemoryEnabled) {
          try {
            await this.codingContextCoordinator.persistMemories({
              initialMessages: messages,
              history,
              codingSession,
              codingSignals,
            })
          } catch (error) {
            this.log.warn('failed to persist coding memories', {
              error: AppError.getMessage(error),
            })
          }
        }
        // loop 正常结束后补一个 done，ExecutionService 会据此完成 execution。
        events.emitRuntime(ChatRuntimeEvents.done())
      }
    })
  }

  // ─── 子 Agent：query 模式（ctx.query 调用） ─────────────────────────────────

  /**
   * 子 Agent 复用主 Agent 同一套 loop，但以 generate 模式运行（不推流式事件）。
   * 返回最终文本结果，由工具作为 tool_result 返回给上层 LLM。
   *
   * 父 Agent 的 abortSignal 透传，父被取消子自动取消。
   */
  async query(task: string, parentCtx: ToolContext, opts: SubAgentOptions = {}): Promise<string> {
    const systemConfig = this.configService.systemConfig
    if (systemConfig.agentExperienceMode !== 'team') {
      throw new AppError('VALIDATION', 'Solo 模式不支持子代理委派。')
    }

    // 子 Agent 不直接向 renderer 推流，最终文本作为父工具调用的结果返回。
    return this.queryLoop.execute({
      task,
      opts,
      parentCtx,
      chatConfig: this.configService.chatConfig,
      systemConfig,
      collectCodingContextSignals: (messages) =>
        this.codingContextCoordinator.collectSignals(messages),
    })
  }
}

export { AgentRunner }
