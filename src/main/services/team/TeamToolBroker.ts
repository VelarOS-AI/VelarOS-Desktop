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
import type { WorkspaceDomainService, WorkspaceRootService } from '../../domain/workspace'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import { TeamModelRouter } from './TeamModelRouter'
import {
  mapTeamWorkerRole,
  mapTeamWorkerRouteCategory,
  resolveTeamWorkerModelConfig,
} from './TeamWorkerRouting'

interface ExecuteTeamNodeParams {
  node: PlanTaskNode
  instruction: string
  config: AgentConfig
  teamStrategy: SystemConfig['teamStrategy']
  intent: IntentEnvelope
  executionApi: ToolExecutionApi
  events: ExecutionEventBus
}

interface TeamWorkerExecutionResult {
  rawText: string
  result: StructuredTaskResult
  trace: TeamModelSelectionTrace
  roleId: AgentRoleId
  codingSnapshot: CodingSessionSnapshot
  isolation: TeamWorkerIsolationSummary
}

interface TeamWorkerRuntimeContext {
  toolContext: ReturnType<AgentContextHelper['buildToolContext']>
  codingSession: CodingSessionTracker
  sessionId: string
  browserSessionId: string | null
  roleId: AgentRoleId
  enabledToolCategories: ToolCategoryId[]
  allowedTools: string[]
}

class TeamToolBroker {
  constructor(
    private readonly agentRunner: AgentRunner,
    private readonly contextHelper: AgentContextHelper,
    private readonly roleEngine: AgentRoleEngine,
    private readonly memoryDomainService: MemoryDomainService,
    private readonly knowledgeDomainService: KnowledgeDomainService,
    private readonly systemDomainService: SystemDomainService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly browserRuntime: ToolBrowserRuntimeApi,
    private readonly modelRouter: TeamModelRouter,
    private readonly configService: ConfigService,
    private readonly toolRegistry: ToolRegistry,
    private readonly selfIterationDomainService?: SelfIterationDomainService
  ) {}

  async executeNode(params: ExecuteTeamNodeParams): Promise<TeamWorkerExecutionResult> {
    const systemConfig = this.configService.getSystemConfig()
    const effectiveSystemConfig =
      systemConfig.teamStrategy === params.teamStrategy
        ? systemConfig
        : {
            ...systemConfig,
            teamStrategy: params.teamStrategy,
          }
    const chatConfig = this.configService.getChatConfig()
    const workerRoleId = mapTeamWorkerRole(params.node.workerType)
    const routeCategory = mapTeamWorkerRouteCategory(params.node.workerType)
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

    const execution = await this.runWorkerQuery({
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
    this.workspaceRootService.forkSessionContext(parentSessionId, sessionId, {
      activeRootOverride: workspaceTargetRoot,
    })
    const baseResolution = this.roleEngine.resolve({
      lockedRoleId: workerRoleId,
      browserModeActive: this.workspaceRootService.isBrowserModeActive(
        browserSessionId ?? sessionId
      ),
      hasWorkspaceRoot: !!this.workspaceRootService.getActiveRootPath(sessionId),
      knownToolNames: this.toolRegistry.names,
      selectedSkillIds: config.selectedSkillIds,
    })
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

    return {
      toolContext: this.contextHelper.buildToolContext({
        abortController: config.abortController ?? new AbortController(),
        config: {
          grantedPermissions: config.grantedPermissions,
          locale: config.locale,
          sessionId,
          browserSessionId,
          windowId: config.windowId,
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
        browserRuntime: this.browserRuntime,
        execution: executionApi,
        query: async () => {
          throw new AppError('VALIDATION', '团队代理工作节点不允许继续派生子代理。')
        },
      }),
      codingSession,
      sessionId,
      browserSessionId,
      roleId: workerRoleId,
      enabledToolCategories,
      allowedTools,
    }
  }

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

  private resolveWorkerBrowserSessionId(
    parentSessionId: string,
    node: PlanTaskNode
  ): string | null {
    if (node.workspaceTarget?.kind === 'browser-site' || node.workerType === 'browser') {
      return node.workspaceTarget?.browserSessionId?.trim() || parentSessionId
    }

    return null
  }

  private resolveAllowedCategories(
    requested: ToolCategoryId[],
    available: ToolCategoryId[]
  ): ToolCategoryId[] {
    const filtered = requested.filter((categoryId) => available.includes(categoryId))
    return requested.length ? filtered : available
  }

  private buildWorkerSessionId(parentSessionId: string, nodeId: string): string {
    return `${parentSessionId}::team-worker::${nodeId}`
  }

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

  private async runWorkerQuery(args: {
    instruction: string
    workerRoleId: AgentRoleId
    workerType: PlanTaskNode['workerType']
    routeCategory: ReturnType<typeof mapTeamWorkerRouteCategory>
    maxSteps: number
    chatConfig: ReturnType<ConfigService['getChatConfig']>
    systemConfig: SystemConfig
    workerContext: ReturnType<AgentContextHelper['buildToolContext']>
    events: ExecutionEventBus
  }): Promise<{
    rawText: string
    trace: TeamModelSelectionTrace
  }> {
    const firstRoute = this.modelRouter.resolve(
      args.workerType,
      args.routeCategory,
      args.chatConfig,
      args.systemConfig
    )

    try {
      const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
        roleId: args.workerRoleId,
        maxSteps: args.maxSteps,
        runtimeOverride: firstRoute.runtimeOverride,
        events: args.events,
      })
      this.modelRouter.markSuccess(firstRoute.runtimeOverride.provider)
      return {
        rawText,
        trace: firstRoute.trace,
      }
    } catch (error) {
      const firstError = AppError.from(error)
      const relaxedRoute = this.modelRouter.createRelaxedOpenRouterRoute(
        firstRoute,
        firstError.message
      )
      if (relaxedRoute) {
        try {
          const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
            roleId: args.workerRoleId,
            maxSteps: args.maxSteps,
            runtimeOverride: relaxedRoute.runtimeOverride,
            events: args.events,
          })
          this.modelRouter.markSuccess(relaxedRoute.runtimeOverride.provider)
          return {
            rawText,
            trace: relaxedRoute.trace,
          }
        } catch (relaxedError) {
          this.modelRouter.markFailure(
            relaxedRoute.runtimeOverride.provider,
            AppError.getMessage(relaxedError)
          )
        }
      }

      if (!relaxedRoute) {
        this.modelRouter.markFailure(firstRoute.runtimeOverride.provider, firstError.message)
      }
      const retryRoute = this.modelRouter.resolve(
        args.workerType,
        args.routeCategory,
        args.chatConfig,
        args.systemConfig
      )
      const canRetry = !this.areRoutesEquivalent(retryRoute, firstRoute)

      if (!canRetry) {
        throw error
      }

      const rawText = await this.agentRunner.query(args.instruction, args.workerContext, {
        roleId: args.workerRoleId,
        maxSteps: args.maxSteps,
        runtimeOverride: retryRoute.runtimeOverride,
        events: args.events,
      })
      this.modelRouter.markSuccess(retryRoute.runtimeOverride.provider)
      return {
        rawText,
        trace: retryRoute.trace,
      }
    }
  }

  private areRoutesEquivalent(
    left: ReturnType<TeamModelRouter['resolve']>,
    right: ReturnType<TeamModelRouter['resolve']>
  ): boolean {
    return (
      left.runtimeOverride.provider === right.runtimeOverride.provider &&
      left.runtimeOverride.model === right.runtimeOverride.model &&
      JSON.stringify(left.runtimeOverride.modelRequestOptions ?? null) ===
        JSON.stringify(right.runtimeOverride.modelRequestOptions ?? null)
    )
  }
}

export { TeamToolBroker }
export type { TeamWorkerExecutionResult }
