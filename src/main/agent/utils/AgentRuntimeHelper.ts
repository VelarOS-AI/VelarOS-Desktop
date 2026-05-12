import { AppError } from '@shared/error'
import type { Logger } from '@shared/logger'
import { MaxExecutionStepCount } from '@shared/constants/steps'
import { ChatRuntimeEvents } from '@shared/types'
import type { AppLocale, ChatProviderId, ModelRequestOptions, SystemConfig } from '@shared/types'
import type {
  AgentConfig,
  DelegationInspectionInput,
  DelegationInspectionResult,
  ToolPermission,
  ToolCodingSessionApi,
  SubAgentOptions,
  ToolContext,
  ToolKnowledgeApi,
  ToolMemoryApi,
  ToolSystemApi,
  ToolWorkspaceApi,
  ToolBrowserApi,
  ToolSelfIterationApi,
} from '../../tools/ToolTypes'
import type { LanguageModelFactory } from '../../model'
import { modelAdapterRegistry } from '../../model'
import { AgentModelResolver } from '../AgentModelResolver'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'

export type AgentProvider = LanguageModelFactory

interface ResolvedAgentRuntime {
  provider: AgentProvider
  providerId: ChatProviderId
  model: string
  contextWindow?: number
  modelRequestOptions?: ModelRequestOptions
  resolutionSource: 'provider-pool' | 'chat-config'
  resolutionTrace: Array<{
    provider: ChatProviderId
    model: string
    status: 'selected' | 'skipped'
    reason?: string
  }>
  fallbackReason?: string
}

interface BuildToolContextOptions {
  abortController: AbortController
  grantedPermissions: ReadonlySet<ToolPermission>
  windowId: number
  sessionId: string
  locale?: AppLocale
  codingSession: ToolCodingSessionApi
  memory: ToolMemoryApi
  knowledge: ToolKnowledgeApi
  workspace: ToolWorkspaceApi
  browser?: ToolBrowserApi
  system: ToolSystemApi
  selfIteration?: ToolSelfIterationApi
  query: (task: string, opts?: SubAgentOptions) => Promise<string>
  inspectDelegation?: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
}

/**
 * AgentRuntimeHelper — Agent 运行时基础能力的聚合点。
 *
 * 该 helper 不负责 turn 循环，而是为 AgentRunner / Solo 循环 / Query 循环提供：
 *  - getMaxSteps：解析步数上限（用户配置 > MaxExecutionStepCount 默认）；
 *  - createAgentProvider / resolveRoleRuntime：把抽象的 AgentConfig 落到具体的 LanguageModel 实例
 *    （含 provider 池择优 + fallback trace）；
 *  - buildToolContext：把所有 domain service / session API 组装成 ToolContext，
 *    让 ToolRegistry 在 turn 期间无需再去全局拿依赖。
 *  - emitMaxStepsReached / shouldAbortOnStreamError 等公共事件/异常工具方法，
 *    保证 stream/query 两条路径在边界场景的处理一致。
 */
class AgentRuntimeHelper {
  private readonly defaultMaxSteps = MaxExecutionStepCount
  private readonly modelResolver = new AgentModelResolver()

  getMaxSteps(config: AgentConfig): number {
    return config.maxSteps ?? this.defaultMaxSteps
  }

  createAgentProvider(
    config: Pick<AgentConfig, 'apiKey' | 'baseURL'> & { provider?: ChatProviderId }
  ): AgentProvider {
    // TODO[主链路-33]: 把统一的聊天 provider 配置交给 ModelAdapterRegistry，得到 AI SDK 可调用的 LanguageModel factory。
    return modelAdapterRegistry.createLanguageModelFactory({
      provider: config.provider ?? 'openrouter',
      apiKey: config.apiKey,
      baseURL: config.baseURL,
    })
  }

  async resolveRoleRuntime(
    config: Pick<AgentConfig, 'provider' | 'model' | 'apiKey' | 'baseURL'>,
    systemConfig: Pick<SystemConfig, 'providerRuntimeConfigs' | 'openRouter'>
  ): Promise<ResolvedAgentRuntime> {
    // TODO[主链路-34]: 每轮调用前解析最终 provider/model/fallback；返回的 provider 会被 AgentStreamTurnHelper 用来创建 model 实例。
    return await this.modelResolver.resolve(config, systemConfig)
  }

  buildToolContext(options: BuildToolContextOptions): ToolContext {
    return {
      abortSignal: options.abortController.signal,
      log: Log.tag('Tool'),
      windowId: options.windowId,
      sessionId: options.sessionId,
      locale: options.locale ?? 'zh-CN',
      grantedPermissions: options.grantedPermissions,
      selectedSkillIds: [],
      developerContext: null,
      hasWorkspaceRoot: () => true,
      isBrowserModeActive: () => options.browser?.isActive() ?? false,
      isToolSystemEnabled: () => true,
      codingSession: options.codingSession,
      memory: options.memory,
      knowledge: options.knowledge,
      workspace: options.workspace,
      browser: options.browser ?? {
        isActive: () => false,
        getContext: () => null,
        enterSite: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器网站工作区能力。')
        },
        leaveSite: async () => undefined,
        showPage: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        hidePage: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        inspectPage: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        captureScreenshot: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        performTargetAction: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        navigatePage: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        scrollPage: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        queryElements: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        getPageDiagnostics: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        typeText: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        pressKey: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        moveMouse: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        clickCoordinates: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        waitForSelector: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        setViewport: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        readPageStorage: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        evaluateScript: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        getPageState: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器页面会话能力。')
        },
        listFiles: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器网站工作区能力。')
        },
        readFile: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器网站工作区能力。')
        },
        writeFile: async () => {
          throw new AppError('VALIDATION', '当前上下文没有浏览器网站工作区能力。')
        },
      },
      system: options.system,
      selfIteration: options.selfIteration ?? {
        getTargetState: () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
        diagnoseTarget: () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
        startTarget: async () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
        stopTarget: () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
        inspectTarget: async () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
        chatWithTarget: async () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
        promoteTarget: async () => {
          throw new AppError('VALIDATION', '当前上下文没有分身调度能力。')
        },
      },
      governance: {
        inspectDelegation:
          options.inspectDelegation ??
          (async () => ({
            allowed: true,
            reason: '未配置委派检察官，默认放行。',
            confidence: 0,
            suggestedRoleId: null,
            suggestedToolCategories: [],
            guidance: null,
          })),
      },
      role: {
        id: 'operator',
        label: '操作者',
        description: '工具运行时默认角色上下文',
        nextAllowedRoles: [],
      },
      execution: null,
      listTools: () => [],
      listToolCategories: () => [],
      getEnabledToolCategories: () => options.codingSession.getEnabledToolCategories(),
      query: options.query,
    }
  }

  handleStreamError(
    error: unknown,
    turn: number,
    abortSignal: AbortSignal,
    events: ExecutionEventBus,
    log: Logger
  ): void {
    const appError = AppError.from(error)
    if (this.isAbortError(error, appError, abortSignal)) {
      const message = this.getAbortMessage(appError, abortSignal)
      log.info('stream aborted', { turn, message })
      this.emitAbort(events, message)
      return
    }

    log.error('stream error', appError)
    events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
  }

  emitMaxStepsReached(steps: number, events: ExecutionEventBus, log: Logger): void {
    log.warn('max steps reached', { steps })
    events.emitRuntime(ChatRuntimeEvents.maxSteps(steps))
    this.emitDone(events)
  }

  emitDone(events: ExecutionEventBus): void {
    events.emitRuntime(ChatRuntimeEvents.done())
  }

  emitContextCompaction(
    input: {
      turn: number
      estimatedTokensBefore: number
      estimatedTokensAfter: number
      percentBefore: number
      percentAfter: number
      removedMessages: number
      passes: number
      targetPercent: number
    },
    events: ExecutionEventBus
  ): void {
    events.emitRuntime(ChatRuntimeEvents.contextCompaction(input))
  }

  emitAbort(events: ExecutionEventBus, message = '运行被终止'): void {
    events.emitRuntime(ChatRuntimeEvents.aborted(message, undefined, 'EXECUTION_ABORTED'))
  }

  private isAbortError(originalError: unknown, error: AppError, abortSignal: AbortSignal): boolean {
    if (abortSignal.aborted) {
      return true
    }

    if (error.code === 'EXECUTION_ABORTED') {
      return true
    }

    const cause = error.cause
    const originalName = this.readErrorName(originalError)
    const causeName = this.readErrorName(cause)
    if (originalName === 'AbortError' || causeName === 'AbortError') {
      return true
    }

    const normalized = error.message.toLowerCase()
    return (
      normalized.includes('abort') ||
      normalized.includes('cancelled') ||
      normalized.includes('canceled')
    )
  }

  private getAbortMessage(error: AppError, abortSignal: AbortSignal): string {
    const reason = abortSignal.reason
    if (typeof reason === 'string' && !reason.isBlank) {
      return reason
    }

    return error.message.isBlank ? '运行被终止' : error.message
  }

  private readErrorName(error: unknown): string | null {
    return error instanceof Error ? error.name : null
  }
}

export { AgentRuntimeHelper }
export type { ResolvedAgentRuntime }
