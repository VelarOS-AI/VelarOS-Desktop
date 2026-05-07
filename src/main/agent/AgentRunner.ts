import type { ModelMessage } from 'ai'
import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type {
  AgentConfig,
  ToolBrowserRuntimeApi,
  ToolContext,
  SubAgentOptions,
} from '../tools/ToolTypes'
import {
  AgentCodingContextCoordinator,
  AgentContextHelper,
  CodingSessionTracker,
  AgentSoloModeStreamLoop,
  AgentQueryLoop,
  AgentRuntimeHelper,
  SoloModeAgentProfile,
} from './AgentHelper'
import type {
  AgentRunnerComponents,
  AgentRunnerDomainServices,
  AgentRunnerInfrastructure,
} from './AgentRunnerTypes'
import type { ConfigService } from '../services/config/ConfigService'
import type { KnowledgeDomainService } from '../domain/knowledge'
import type { MemoryDomainService } from '../domain/memory'
import type { SelfIterationDomainService } from '../domain/selfIteration'
import type { SystemDomainService } from '../domain/system'
import type { WorkspaceDomainService, WorkspaceRootService } from '../domain/workspace'
import { DefaultEnabledToolCategories } from '../tools/ToolCatalog'
import {
  getToolCategoriesForPromptFeatures,
  normalizePromptFeatures,
} from '../tools/utils/PromptFeatureToolAccess'
import type { ToolRegistry } from '../tools/ToolRegistry'
import type { ExecutionEventBus } from '../events/ExecutionEventBus'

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
  private readonly log = Log.tag('AgentRunner')

  // ─── 聚合依赖（展开保存，保持原有访问模式） ──────────────────────────────────
  private readonly runtimeHelper: AgentRuntimeHelper
  private readonly contextHelper: AgentContextHelper
  private readonly codingContextCoordinator: AgentCodingContextCoordinator
  private readonly soloModeStreamLoop: AgentSoloModeStreamLoop
  private readonly queryLoop: AgentQueryLoop
  private readonly soloModeProfile: SoloModeAgentProfile
  private readonly memoryDomainService: MemoryDomainService
  private readonly knowledgeDomainService: KnowledgeDomainService
  private readonly selfIterationDomainService: SelfIterationDomainService
  private readonly systemDomainService: SystemDomainService
  private readonly workspaceRootService: WorkspaceRootService
  private readonly workspaceDomainService: WorkspaceDomainService
  private readonly browserRuntime: ToolBrowserRuntimeApi
  private readonly configService: ConfigService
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
    this.browserRuntime = infrastructure.browserRuntime
    this.configService = infrastructure.configService
    this.toolRegistry = infrastructure.toolRegistry
  }

  // ─── 主 Agent：stream 模式 ──────────────────────────────────────────────────
  async stream(
    messages: ModelMessage[],
    config: AgentConfig,
    events: ExecutionEventBus
  ): Promise<void> {
    return this.streamSoloWorker(messages, config, events)
  }

  async streamSoloWorker(
    messages: ModelMessage[],
    config: AgentConfig,
    events: ExecutionEventBus
  ): Promise<void> {
    const systemConfig = this.configService.getSystemConfig()
    const abortController = config.abortController ?? new AbortController()
    const maxSteps = this.runtimeHelper.getMaxSteps(config)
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
    systemConfig: ReturnType<ConfigService['getSystemConfig']>,
    abortController: AbortController,
    maxSteps: number,
    sessionId: string,
    events: ExecutionEventBus
  ): Promise<void> {
    return this.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const initialPromptFeatures = normalizePromptFeatures(config.promptFeatures ?? [])
      const initialToolCategories = [
        ...new Set([
          ...DefaultEnabledToolCategories,
          ...getToolCategoriesForPromptFeatures(initialPromptFeatures),
        ]),
      ]
      const codingSession = new CodingSessionTracker(initialToolCategories, initialPromptFeatures)
      const resolution = this.soloModeProfile.resolve({
        browserModeActive: this.workspaceRootService.isBrowserModeActive(sessionId),
        knownToolNames: this.toolRegistry.names,
        hasWorkspaceRoot: !!this.workspaceRootService.getActiveRootPath(sessionId),
        selectedSkillIds: config.selectedSkillIds,
      })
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
        browserRuntime: this.browserRuntime,
        execution: config.execution ?? null,
        query: async () => {
          throw new AppError('VALIDATION', 'Solo 模式不支持子代理委派。')
        },
      })
      const history: ModelMessage[] = [...messages]
      const loopResult = await this.soloModeStreamLoop.execute({
        history,
        config,
        chatConfig: this.configService.getChatConfig(),
        systemConfig,
        abortController,
        maxSteps,
        toolContext,
        resolution,
        events,
      })

      if (loopResult.status === 'completed') {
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
    const systemConfig = this.configService.getSystemConfig()
    if (systemConfig.agentExperienceMode !== 'team') {
      throw new AppError('VALIDATION', 'Solo 模式不支持子代理委派。')
    }

    return this.queryLoop.execute({
      task,
      opts,
      parentCtx,
      chatConfig: this.configService.getChatConfig(),
      systemConfig,
      collectCodingContextSignals: (messages) =>
        this.codingContextCoordinator.collectSignals(messages),
    })
  }
}

export { AgentRunner }
