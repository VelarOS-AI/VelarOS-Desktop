import {
  mapTeamWorkerRole,
  mapTeamWorkerRouteCategory,
  resolveTeamWorkerModelConfig,
  runAutomaticVerification,
  type TeamModelRouter,
} from '@velaros/agent-runtime'
import type { KnowledgeDomain, MemoryDomain } from '@velaros/memory-knowledge'

import { AppError } from '@shared/error'
import type {
  AgentConfig,
  AgentRoleId,
  IntentEnvelope,
  PlanTaskNode,
  StructuredTaskResult,
  SystemConfig,
  TeamModelSelectionTrace,
  TeamWorkerIsolationSummary,
  ToolCategoryId,
  ToolExecutionApi,
  WorkspaceTaskTarget,
} from '@shared/types'

import { type AgentRoleEngine } from '../../agent/AgentRoleEngine'
import type { AgentRunner } from '../../agent/AgentRunner'
import { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import { type ToolContextBuilder } from '../../agent/context/ToolContext'
import { resolveRuntimePromptFeatures } from '../../agent/RuntimePromptFeatures'
import type { ConfigService } from '../../config/Service'
import type { SelfIterationDomainService } from '../../selfIteration/Domain'
import type { SystemDomainService } from '../../system/domain/Service'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { CodingSessionSnapshot, ToolBrowserRuntimeApi } from '../../tools/ToolTypes'
import type {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
} from '../../workspace/domain'
import type { ExecutionEventBus } from '../Events'

import { resolveTeamRuntimeSystemConfig } from './TeamRuntimeConfig'
import { WorkerQueryRunner } from './WorkerQueryRunner'

const StructuredTaskResultStartTag = '<structured_task_result>'
const StructuredTaskResultEndTag = '</structured_task_result>'
const log = Log.tag('TeamToolBroker')

type ParsedStructuredTaskResult = Partial<StructuredTaskResult>

interface ExecuteTeamNodeParams {
  /** 要执行的计划节点。 */
  node: PlanTaskNode
  /** 已构建好的节点指令。 */
  instruction: string
  /** worker 基础 Agent 配置。 */
  config: AgentConfig
  /** 团队任务意图。 */
  intent: IntentEnvelope
  /** 执行 API。 */
  executionApi: ToolExecutionApi
  /** 事件总线。 */
  events: ExecutionEventBus
  /** 本次 Team 执行共享的总步数预算；直接调用时可省略并使用系统默认预算。 */
  teamStepBudget?: TeamStepBudget
}

interface TeamStepBudget {
  maxSteps: number
  getRemainingSteps(): number
  consumeStep(): void
}

interface TeamWorkerExecutionResult {
  /** worker 原始文本输出。 */
  rawText: string
  /** 结构化节点结果，供后续节点和 UI 使用。 */
  result: StructuredTaskResult
  /** 模型路由 trace。 */
  trace: TeamModelSelectionTrace
  /** worker 实际角色。 */
  roleId: AgentRoleId
  /** worker coding session 快照。 */
  codingSnapshot: CodingSessionSnapshot
  /** worker 隔离摘要。 */
  isolation: TeamWorkerIsolationSummary
}

function createStandaloneTeamStepBudget(maxSteps: number): TeamStepBudget {
  let usedSteps = 0

  return {
    maxSteps,
    getRemainingSteps: () => Math.max(maxSteps - usedSteps, 0),
    consumeStep: () => {
      if (usedSteps >= maxSteps) {
        throw new AppError('MAX_STEPS', `Team 模式达到总步数预算（${maxSteps}），未能完成任务。`)
      }

      usedSteps += 1
    },
  }
}

interface TeamWorkerRuntimeContext {
  /** worker 独立 ToolContext。 */
  toolContext: ReturnType<ToolContextBuilder['buildToolContext']>
  /** worker 独立 coding session。 */
  codingSession: CodingSessionTracker
  /** worker 派生 session id。 */
  sessionId: string
  /** 需要复用浏览器上下文时的 browser session id。 */
  browserSessionId: Nullable<string>
  /** worker 角色。 */
  roleId: AgentRoleId
  /** worker 可用工具分类。 */
  enabledToolCategories: ToolCategoryId[]
  /** worker 可用工具名。 */
  allowedTools: string[]
}

function stripStructuredTaskResultBlock(text: string): string {
  const startIndex = text.lastIndexOf(StructuredTaskResultStartTag)
  const endIndex = text.lastIndexOf(StructuredTaskResultEndTag)
  if (startIndex < 0 || endIndex < startIndex) {
    return text
  }

  return `${text.slice(0, startIndex)}${text.slice(endIndex + StructuredTaskResultEndTag.length)}`
}

function parseStructuredTaskResult(text: string): Nullable<ParsedStructuredTaskResult> {
  const startIndex = text.lastIndexOf(StructuredTaskResultStartTag)
  const endIndex = text.lastIndexOf(StructuredTaskResultEndTag)
  if (startIndex < 0 || endIndex < startIndex) {
    return null
  }

  const rawJson = text.slice(startIndex + StructuredTaskResultStartTag.length, endIndex).trim()
  if (!rawJson) {
    return null
  }

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>
    return {
      summary: isString(parsed.summary) ? parsed.summary : undefined,
      artifacts: normalizeStructuredTaskArtifacts(parsed.artifacts),
      openIssues: normalizeStringArray(parsed.openIssues),
      nextRecommendation: isString(parsed.nextRecommendation) ? parsed.nextRecommendation : null,
      verificationStatus: normalizeVerificationStatus(parsed.verificationStatus) ?? 'unknown',
    }
  } catch (error) {
    log.debug('解析 worker 结构化结果失败，继续使用原始文本兜底', {
      error: String(error),
    })
    return null
  }
}

function normalizeStructuredTaskArtifacts(value: unknown): StructuredTaskResult['artifacts'] {
  if (!isArray(value)) {
    return []
  }

  return value
    .map((artifact) => {
      if (!artifact || !isObject(artifact)) {
        return null
      }
      const candidate = artifact as Record<string, unknown>
      return isString(candidate.kind) && isString(candidate.label) && isString(candidate.value)
        ? {
            kind: candidate.kind,
            label: candidate.label,
            value: candidate.value,
          }
        : null
    })
    .filter((artifact): artifact is StructuredTaskResult['artifacts'][number] => !!artifact)
}

function normalizeStringArray(value: unknown): string[] {
  return isArray(value) ? value.filter((item): item is string => isString(item)) : []
}

function normalizeVerificationStatus(
  value: unknown
): Nullable<StructuredTaskResult['verificationStatus']> {
  return value === 'passed' || value === 'failed' || value === 'timed-out' || value === 'unknown'
    ? value
    : null
}

/**
 * Team 工具 broker。
 *
 * 它把计划节点转换成一个隔离的 worker runtime：
 * 独立 session、收窄后的角色/工具、模型路由、coding session 和 ToolContext。
 */
class ToolBroker {
  private readonly workerQueryRunner: WorkerQueryRunner

  constructor(
    agentRunner: AgentRunner,
    private readonly contextHelper: ToolContextBuilder,
    private readonly roleEngine: AgentRoleEngine,
    private readonly memoryDomainService: MemoryDomain,
    private readonly knowledgeDomainService: KnowledgeDomain,
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly workspaceKernelRegistry: WorkspaceKernelRegistry,
    private readonly browserRuntime: ToolBrowserRuntimeApi,
    modelRouter: TeamModelRouter,
    private readonly configService: ConfigService,
    private readonly toolRegistry: ToolRegistry,
    private readonly selfIterationDomainService?: SelfIterationDomainService
  ) {
    this.workerQueryRunner = new WorkerQueryRunner(agentRunner, modelRouter)
  }

  /** 执行一个团队计划节点。 */
  public async executeNode(params: ExecuteTeamNodeParams): Promise<TeamWorkerExecutionResult> {
    // 按本次思考深度覆盖系统配置，保证 UI 临时选择立即生效。
    const systemConfig = resolveTeamRuntimeSystemConfig(
      this.configService.systemConfig,
      params.config
    )
    const thinkingDepth = params.config.thinkingDepth ?? systemConfig.thinkingDepth
    const depthSystemConfig =
      systemConfig.thinkingDepth === thinkingDepth
        ? systemConfig
        : {
            ...systemConfig,
            thinkingDepth,
          }
    const effectiveSystemConfig = depthSystemConfig
    const persistedChatConfig = this.configService.chatConfig
    const chatConfig = {
      ...persistedChatConfig,
      provider: params.config.provider,
      model: params.config.model,
      apiKey: params.config.apiKey,
      baseURL: params.config.baseURL,
    }
    const workerRoleId = mapTeamWorkerRole(params.node.workerType)
    const routeCategory = mapTeamWorkerRouteCategory(params.node.workerType)
    // 每类 worker 可配置不同模型/步数。
    const workerModelConfig = resolveTeamWorkerModelConfig(
      effectiveSystemConfig,
      params.node.workerType
    )
    const teamStepBudget =
      params.teamStepBudget ?? createStandaloneTeamStepBudget(effectiveSystemConfig.teamMaxSteps)
    const remainingSteps = teamStepBudget.getRemainingSteps()
    if (remainingSteps <= 0) {
      throw new AppError(
        'MAX_STEPS',
        `Team 模式达到总步数预算（${teamStepBudget.maxSteps}），未能完成任务。`
      )
    }
    const baseWorkerMaxSteps =
      workerModelConfig.maxSteps ?? effectiveSystemConfig.teamWorkerMaxSteps
    const workerMaxSteps = Math.min(baseWorkerMaxSteps, remainingSteps)
    const workerRuntime = this.buildWorkerContext(
      params.node,
      params.config,
      params.executionApi,
      effectiveSystemConfig,
      workerRoleId
    )
    // workerQueryRunner 会选择模型并运行子 Agent query。
    const execution = await this.workerQueryRunner.run({
      instruction: params.instruction,
      workerRoleId,
      routeCategory,
      workerType: params.node.workerType,
      maxSteps: workerMaxSteps,
      chatConfig,
      systemConfig: effectiveSystemConfig,
      workerContext: workerRuntime.toolContext,
      events: params.events,
      onStep: () => teamStepBudget.consumeStep(),
      requestAdditionalSteps: () =>
        Math.min(baseWorkerMaxSteps, teamStepBudget.getRemainingSteps()),
    })
    const verificationGate =
      params.node.kind === 'verify'
        ? await runAutomaticVerification({
            mode: effectiveSystemConfig.autoVerificationMode,
            toolContext: workerRuntime.toolContext,
            events: params.events,
          })
        : null
    // 自动验证 gate 的 followupMessage 也进入节点 rawText，供后续修复计划判断。
    const rawText = verificationGate?.followupMessage
      ? [execution.rawText.trim(), verificationGate.followupMessage].filter(Boolean).join('\n\n')
      : execution.rawText
    const parsedStructuredResult = parseStructuredTaskResult(rawText)
    const visibleText =
      stripStructuredTaskResultBlock(rawText).trim() ||
      parsedStructuredResult?.summary?.trim() ||
      rawText.trim()

    return {
      rawText: visibleText,
      trace: execution.trace,
      roleId: workerRoleId,
      result: this.buildStructuredResult(
        params.node,
        rawText,
        execution.trace,
        workerRuntime.codingSession,
        parsedStructuredResult
      ),
      codingSnapshot: workerRuntime.codingSession.getSnapshot(),
      isolation: this.buildIsolationSummary(
        params.node,
        workerRuntime,
        workerRuntime.codingSession.getSnapshot()
      ),
    }
  }

  /** 构建 worker 独立运行上下文。 */
  private buildWorkerContext(
    node: PlanTaskNode,
    config: AgentConfig,
    executionApi: ToolExecutionApi,
    systemConfig: SystemConfig,
    workerRoleId: AgentRoleId
  ): TeamWorkerRuntimeContext {
    const parentSessionId = config.sessionId ?? `window:${config.windowId ?? 0}`
    const sessionId = this.buildWorkerSessionId(parentSessionId, node.id)
    const workspaceTargetRoot = this.resolveWorkerWorkspaceRoot(
      parentSessionId,
      node.workspaceTarget
    )
    const browserSessionId = this.resolveWorkerBrowserSessionId(parentSessionId, node)
    // 派生 session 继承父 session root 列表，并可覆盖 active root 到节点目标项目。
    this.workspaceRootService.forkSessionContext(parentSessionId, sessionId, {
      activeRootOverride: workspaceTargetRoot,
    })
    const browserModeActive = this.workspaceRootService.isBrowserModeActive(
      browserSessionId ?? sessionId
    )
    // worker 按目标 workerType 锁定角色。
    const baseResolution = this.roleEngine.resolve({
      lockedRoleId: workerRoleId,
      browserModeActive,
      hasWorkspaceRoot: this.workspaceRootService.hasActiveProjectRoot(sessionId),
      knownToolNames: this.toolRegistry.names,
      selectedSkillIds: config.selectedSkillIds,
    })
    // 节点声明的 allowedCapabilities 会进一步收窄角色默认工具分类。
    const enabledToolCategories = this.resolveAllowedCategories(
      node.allowedCapabilities,
      baseResolution.enabledToolCategories
    )
    const allowedTools = baseResolution.allowedTools.filter((toolName) => {
      const descriptor = this.toolRegistry.getDescriptor(toolName)
      return !!descriptor && enabledToolCategories.includes(descriptor.categoryId)
    })
    const workerResolution = {
      ...baseResolution,
      allowedTools,
      enabledToolCategories,
      nextAllowedRoles: [],
    }
    const workerPromptFeatures = resolveRuntimePromptFeatures({
      promptFeatures: config.promptFeatures,
      browserModeActive,
    })
    const codingSession = new CodingSessionTracker(
      enabledToolCategories,
      workerPromptFeatures,
      [],
      [],
      {
        thinkingDepth: systemConfig.thinkingDepth,
        toolSurfaceProfile: config.toolSurfaceProfile,
      }
    )
    const workerConfig = {
      ...config,
      sessionId,
      browserSessionId,
      promptFeatures: workerPromptFeatures,
    }

    // ToolContext 中 query 被禁用，团队 worker 不允许继续派生子代理。
    const toolContext = this.contextHelper.buildToolContext({
      abortController: config.abortController ?? new AbortController(),
      config: workerConfig,
      codingSession,
      roleState: {
        getAllowedToolNames: () => allowedTools,
        getEnabledToolCategories: () => enabledToolCategories,
        getResolution: () => workerResolution,
      },
      memoryDomainService: this.memoryDomainService,
      knowledgeDomainService: this.knowledgeDomainService,
      selfIterationDomainService: this.selfIterationDomainService,
      disabledToolNames: systemConfig.disabledToolNames,
      systemDomainService: this.systemDomainService,
      workspaceRootService: this.workspaceRootService,
      workspaceDomainService: this.workspaceDomainService,
      workspaceKernelRegistry: this.workspaceKernelRegistry,
      browserRuntime: this.browserRuntime,
      execution: executionApi,
      query: async () => {
        throw new AppError('VALIDATION', '团队代理工作节点不允许继续派生子代理。')
      },
    })
    // 让 reminder 调度器走 ToolRegistry 派生工具名，避免回退到静态 catalog。
    codingSession.attachToolContext(toolContext)

    return {
      toolContext,
      codingSession,
      sessionId,
      browserSessionId,
      roleId: workerRoleId,
      enabledToolCategories,
      allowedTools,
    }
  }

  /** 解析节点指定的工作区 root。 */
  private resolveWorkerWorkspaceRoot(
    parentSessionId: string,
    target: LooseOptional<WorkspaceTaskTarget>
  ): Nullable<string> {
    if (!target) {
      return null
    }

    switch (target.kind) {
      case 'project':
        return target.rootPath?.trim() ? target.rootPath : null
      case 'session':
        return (
          target.rootPath?.trim() || this.workspaceRootService.getSessionRootPath(parentSessionId)
        )
      default:
        return null
    }
  }

  /** 浏览器节点复用父 browser session，其余节点默认使用自身 session。 */
  private resolveWorkerBrowserSessionId(
    parentSessionId: string,
    node: PlanTaskNode
  ): Nullable<string> {
    if (node.workspaceTarget?.kind === 'browser-site' || node.workerType === 'browser') {
      return node.workspaceTarget?.browserSessionId?.trim() || parentSessionId
    }

    return null
  }

  /** 按节点请求分类和角色可用分类求交集。 */
  private resolveAllowedCategories(
    requested: ToolCategoryId[],
    available: ToolCategoryId[]
  ): ToolCategoryId[] {
    const filtered = requested.filter((categoryId) => available.includes(categoryId))
    return !requested.isEmpty ? filtered : available
  }

  /** 生成 worker 派生 session id。 */
  private buildWorkerSessionId(parentSessionId: string, nodeId: string): string {
    return `${parentSessionId}::team-worker::${nodeId}`
  }

  /** 把 worker 原始输出和 coding session 状态整理成结构化结果。 */
  private buildStructuredResult(
    node: PlanTaskNode,
    rawText: string,
    trace: TeamModelSelectionTrace,
    codingSession: CodingSessionTracker,
    parsedResult: Nullable<ParsedStructuredTaskResult>
  ): StructuredTaskResult {
    const snapshot = codingSession.getSnapshot()
    const visibleText = stripStructuredTaskResultBlock(rawText).trim()
    const parsedVerificationStatus = normalizeVerificationStatus(parsedResult?.verificationStatus)
    const verificationStatus =
      snapshot.latestVerificationStatus && snapshot.latestVerificationStatus !== 'unknown'
        ? snapshot.latestVerificationStatus
        : (parsedVerificationStatus ?? snapshot.latestVerificationStatus ?? 'unknown')
    const changedPaths = snapshot.modifiedPaths.slice(0, 8)
    const artifacts = [
      {
        kind: 'model-route',
        label: 'Model route',
        value: `${trace.provider} / ${trace.model}`,
      },
      ...(!changedPaths.isEmpty
        ? [
            {
              kind: 'changed-paths',
              label: 'Changed files',
              value: changedPaths.join(', '),
            },
          ]
        : []),
      ...(parsedResult?.artifacts ?? []),
    ]
    const parsedOpenIssues = isArray(parsedResult?.openIssues)
      ? parsedResult.openIssues.filter((issue): issue is string => isString(issue))
      : []
    const snapshotOpenIssues = snapshot.activeVerificationFailure?.issues ?? []

    return {
      summary:
        isString(parsedResult?.summary) && parsedResult.summary.trim()
          ? parsedResult.summary.trim()
          : visibleText || `${node.title} 已完成。`,
      artifacts,
      openIssues: [...parsedOpenIssues, ...snapshotOpenIssues],
      nextRecommendation: isString(parsedResult?.nextRecommendation)
        ? parsedResult.nextRecommendation
        : snapshot.activeVerificationFailure
          ? '需要回到规划阶段补充修复子图。'
          : null,
      verificationStatus,
    }
  }

  /** 生成 worker 隔离摘要，供黑板和调试面板理解该 worker 能做什么、改了什么。 */
  private buildIsolationSummary(
    node: PlanTaskNode,
    workerRuntime: TeamWorkerRuntimeContext,
    snapshot: CodingSessionSnapshot
  ): TeamWorkerIsolationSummary {
    return {
      nodeId: node.id,
      sessionId: workerRuntime.sessionId,
      roleId: workerRuntime.roleId,
      allowedToolCategories: workerRuntime.enabledToolCategories,
      allowedTools: workerRuntime.allowedTools,
      readScopes: node.readScopes,
      writeScope: node.writeScope,
      workspaceTarget: toNullable(node.workspaceTarget),
      modifiedPaths: snapshot.modifiedPaths,
      hasWorkspaceEdits: snapshot.hasWorkspaceEdits,
      needsChangeInspection: snapshot.needsChangeInspection,
      needsVerificationCommand: snapshot.needsVerificationCommand,
      verificationStatus: snapshot.latestVerificationStatus,
      verificationFailure: snapshot.activeVerificationFailure
        ? {
            command: snapshot.activeVerificationFailure.command,
            status: snapshot.activeVerificationFailure.status,
            issues: [...snapshot.activeVerificationFailure.issues],
          }
        : null,
    }
  }
}

export { ToolBroker }
export type { TeamStepBudget, TeamWorkerExecutionResult }
export { ToolBroker as TeamToolBroker }
