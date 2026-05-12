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
import type { CodingSessionSnapshot, ToolBrowserRuntimeApi } from '../../tools/ToolTypes'
import { AgentRoleEngine } from '../../agent/AgentRoleEngine'
import { runAutomaticVerification } from '../../agent/utils/AutoVerificationHelper'
import { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import { AgentContextHelper } from '../../agent/utils/AgentContextHelper'
import type { AgentRunner } from '../../agent/AgentRunner'
import type { ConfigService } from '../config/ConfigService'
import type { KnowledgeDomainService } from '../../domain/knowledge'
import type { MemoryDomainService } from '../../domain/memory'
import type { SelfIterationDomainService } from '../../domain/selfIteration'
import type { SystemDomainService } from '../../domain/system'
import type { WorkspaceDomainService, WorkspaceKernelRegistry, WorkspaceRootService } from '../../domain/workspace'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import { TeamModelRouter } from './TeamModelRouter'
import {
  mapTeamWorkerRole,
  mapTeamWorkerRouteCategory,
  resolveTeamWorkerModelConfig,
} from './TeamWorkerRouting'
import { TeamWorkerQueryRunner } from './TeamWorkerQueryRunner'

interface ExecuteTeamNodeParams {
  /** 要执行的计划节点。 */
  node: PlanTaskNode
  /** 已构建好的节点指令。 */
  instruction: string
  /** worker 基础 Agent 配置。 */
  config: AgentConfig
  /** 当前 team 策略。 */
  teamStrategy: SystemConfig['teamStrategy']
  /** 团队任务意图。 */
  intent: IntentEnvelope
  /** 执行 API。 */
  executionApi: ToolExecutionApi
  /** 事件总线。 */
  events: ExecutionEventBus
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

interface TeamWorkerRuntimeContext {
  /** worker 独立 ToolContext。 */
  toolContext: ReturnType<AgentContextHelper['buildToolContext']>
  /** worker 独立 coding session。 */
  codingSession: CodingSessionTracker
  /** worker 派生 session id。 */
  sessionId: string
  /** 需要复用浏览器上下文时的 browser session id。 */
  browserSessionId: string | null
  /** worker 角色。 */
  roleId: AgentRoleId
  /** worker 可用工具分类。 */
  enabledToolCategories: ToolCategoryId[]
  /** worker 可用工具名。 */
  allowedTools: string[]
}

/**
 * Team 工具 broker。
 *
 * 它把计划节点转换成一个隔离的 worker runtime：
 * 独立 session、收窄后的角色/工具、模型路由、coding session 和 ToolContext。
 */
class TeamToolBroker {
  private readonly workerQueryRunner: TeamWorkerQueryRunner

  constructor(
    agentRunner: AgentRunner,
    private readonly contextHelper: AgentContextHelper,
    private readonly roleEngine: AgentRoleEngine,
    private readonly memoryDomainService: MemoryDomainService,
    private readonly knowledgeDomainService: KnowledgeDomainService,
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
    this.workerQueryRunner = new TeamWorkerQueryRunner(agentRunner, modelRouter)
  }

  /** 执行一个团队计划节点。 */
  async executeNode(params: ExecuteTeamNodeParams): Promise<TeamWorkerExecutionResult> {
    // 按本次 teamStrategy 覆盖系统配置，保证 UI 临时策略立即生效。
    const systemConfig = this.configService.systemConfig
    const effectiveSystemConfig =
      systemConfig.teamStrategy === params.teamStrategy
        ? systemConfig
        : {
            ...systemConfig,
            teamStrategy: params.teamStrategy,
          }
    const chatConfig = this.configService.chatConfig
    const workerRoleId = mapTeamWorkerRole(params.node.workerType)
    const routeCategory = mapTeamWorkerRouteCategory(params.node.workerType)
    // 每类 worker 可配置不同模型/步数。
    const workerModelConfig = resolveTeamWorkerModelConfig(
      effectiveSystemConfig,
      params.node.workerType
    )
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
      maxSteps: workerModelConfig.maxSteps,
      chatConfig,
      systemConfig: effectiveSystemConfig,
      workerContext: workerRuntime.toolContext,
      events: params.events,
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

    return {
      rawText,
      trace: execution.trace,
      roleId: workerRoleId,
      result: this.buildStructuredResult(
        params.node,
        rawText,
        execution.trace,
        workerRuntime.codingSession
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
    // worker 按目标 workerType 锁定角色。
    const baseResolution = this.roleEngine.resolve({
      lockedRoleId: workerRoleId,
      browserModeActive: this.workspaceRootService.isBrowserModeActive(
        browserSessionId ?? sessionId
      ),
      hasWorkspaceRoot: !!this.workspaceRootService.getActiveRootPath(sessionId),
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
    const codingSession = new CodingSessionTracker(enabledToolCategories)

    // ToolContext 中 query 被禁用，团队 worker 不允许继续派生子代理。
    const toolContext = this.contextHelper.buildToolContext({
      abortController: config.abortController ?? new AbortController(),
      config: {
        grantedPermissions: config.grantedPermissions,
        locale: config.locale,
        sessionId,
        browserSessionId,
        windowId: config.windowId,
        developerContext: config.developerContext ?? null,
      },
      permissions: systemConfig.permissions,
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
    target: WorkspaceTaskTarget | null | undefined
  ): string | null {
    if (!target) {
      return null
    }

    if (target.kind === 'project' && target.rootPath?.trim()) {
      return target.rootPath
    }

    if (target.kind === 'session') {
      return (
        target.rootPath?.trim() || this.workspaceRootService.getSessionRootPath(parentSessionId)
      )
    }

    return null
  }

  /** 浏览器节点复用父 browser session，其余节点默认使用自身 session。 */
  private resolveWorkerBrowserSessionId(
    parentSessionId: string,
    node: PlanTaskNode
  ): string | null {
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
    return requested.length ? filtered : available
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
    codingSession: CodingSessionTracker
  ): StructuredTaskResult {
    const snapshot = codingSession.getSnapshot()
    const verificationStatus = snapshot.latestVerificationStatus ?? 'unknown'
    const changedPaths = snapshot.modifiedPaths.slice(0, 8)
    const artifacts = [
      {
        kind: 'model-route',
        label: 'Model route',
        value: `${trace.provider} / ${trace.model}`,
      },
      ...(changedPaths.length
        ? [
            {
              kind: 'changed-paths',
              label: 'Changed files',
              value: changedPaths.join(', '),
            },
          ]
        : []),
    ]

    return {
      summary: rawText.trim() || `${node.title} 已完成。`,
      artifacts,
      openIssues: snapshot.activeVerificationFailure?.issues ?? [],
      nextRecommendation: snapshot.activeVerificationFailure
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
      workspaceTarget: node.workspaceTarget ?? null,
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

export { TeamToolBroker }
export type { TeamWorkerExecutionResult }
