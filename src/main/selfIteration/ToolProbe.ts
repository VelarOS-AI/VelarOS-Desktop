import type {
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationToolProbeResult,
} from '@shared/types'

import { OrchestratorReplayAudit } from '../agent/OrchestratorReplay'
import type { ExecutionService } from '../execution/domain/ExecutionService'

import {
  buildToolProbeContextBundle,
  type ToolProbeContextBundleDependencies,
} from './ToolProbeContextBundle'
import { ToolProbeEventRecorder } from './ToolProbeEventRecorder'
import {
  buildToolProbeNextActions,
  previewOutput,
  previewText,
} from './ToolProbePresentation'
import { resolveToolProbePromptFeatures } from './ToolProbePromptFeatures'
import {
  assessToolProbeRisk,
  isBlockedToolProbeError,
  resolveToolProbePreflightError,
  shouldAllowHighRiskToolProbe,
} from './ToolProbeRiskPolicy'
import { buildRuntimeToolCatalog } from './ToolProbeRuntimeCatalog'
import {
  normalizeOrchestratorPhase,
  normalizeProbeArgs,
  shouldUseOrchestrator,
} from './ToolProbeRuntimeRequest'
import {
  buildToolProbeSyntheticTurnContext,
  type ToolProbeSyntheticTurnContextDependencies,
} from './ToolProbeSyntheticTurnContext'
import {
  buildTakeoverActionRoutes,
  buildTakeoverProtocol,
  nextActionsForTakeover,
  normalizeTakeoverIntent,
} from './ToolProbeTakeoverProtocol'

interface SelfIterationToolProbeServiceDependencies
  extends ToolProbeContextBundleDependencies,
    ToolProbeSyntheticTurnContextDependencies {
  executionService: ExecutionService
}

function nowIso(): string {
  return new Date().toISOString()
}

/** 外部 supervisor 工具试调用服务：按内部 Agent 上下文真实执行单个工具并写回监督账本。 */
class SelfIterationToolProbeService {
  private readonly eventRecorder: ToolProbeEventRecorder
  private readonly replayAudit: OrchestratorReplayAudit

  constructor(private readonly dependencies: SelfIterationToolProbeServiceDependencies) {
    this.eventRecorder = new ToolProbeEventRecorder(dependencies.selfIterationDomainService)
    this.replayAudit = new OrchestratorReplayAudit(dependencies.toolRegistry)
  }

  /** 试调用一个内部工具，返回可见性、权限、输出、错误和可审计事件。 */
  public async probeTool(
    request: SelfIterationSupervisorProbeToolRequest
  ): Promise<SelfIterationToolProbeResult> {
    const startedAt = nowIso()
    const startedMs = Date.now()
    const sessionId = request.sessionId?.trim() || `tool-probe:${request.taskId}`
    const requestedBy = toNullable(request.requestedBy?.trim() || null)
    const args = normalizeProbeArgs(request.args)
    const allowHighRisk = shouldAllowHighRiskToolProbe(request)

    this.dependencies.workspaceRootService.setActiveRoot(sessionId, request.workspaceRoot)

    return this.dependencies.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const promptFeatures = resolveToolProbePromptFeatures(request)
      const toolContextBundle = buildToolProbeContextBundle({
        dependencies: this.dependencies,
        request,
        sessionId,
        promptFeatures,
      })
      const descriptor = this.dependencies.toolRegistry.getDescriptor(request.toolName)
      const permissions = descriptor?.permissions ?? []
      const categoryId = toNullable(descriptor?.categoryId)
      const visible = toolContextBundle.allowedTools.includes(request.toolName)
      const risk = assessToolProbeRisk({
        toolName: request.toolName,
        args,
        capabilities: descriptor?.capabilities,
        permissions,
        categoryId,
      })
      const preflightError = resolveToolProbePreflightError({
        toolName: request.toolName,
        descriptorFound: Boolean(descriptor),
        visible,
        risk,
        allowHighRisk,
      })

      const executionResult = preflightError
        ? {
            ok: false as const,
            error: preflightError,
            output: {
              error: isBlockedToolProbeError(preflightError)
                ? 'tool_unavailable'
                : 'tool_blocked',
              reason: preflightError,
              toolName: request.toolName,
            },
          }
        : await this.replayAudit.executeTool({
            toolCallId: `tool-probe:${request.taskId}:${Date.now()}`,
            toolName: request.toolName,
            args,
            toolContext: toolContextBundle.toolContext,
          })
      const completedAt = nowIso()
      const error = executionResult.ok ? null : executionResult.error
      const status = preflightError
        ? 'blocked'
        : executionResult.ok
          ? 'passed'
          : isBlockedToolProbeError(error)
            ? 'blocked'
            : 'failed'
      const output = executionResult.output
      const outputPreview = previewOutput(output)
      const baseResult: SelfIterationToolProbeResult = {
        schemaVersion: 1,
        kind: 'velaros.selfIterationToolProbe',
        generatedAt: completedAt,
        taskId: request.taskId,
        workspaceRoot: request.workspaceRoot,
        runId: toNullable(request.runId),
        sessionId,
        requestedBy,
        toolName: request.toolName,
        status,
        visible,
        categoryId,
        permissions,
        promptFeatures,
        enabledToolCategories: toolContextBundle.enabledToolCategories,
        availableToolCount: toolContextBundle.allowedTools.length,
        allowHighRisk,
        startedAt,
        completedAt,
        durationMs: Date.now() - startedMs,
        output,
        outputPreview,
        error,
        event: null,
        nextActions: buildToolProbeNextActions(status, request.toolName, error),
      }
      const event = this.eventRecorder.recordProbeEvent(request, baseResult, risk.reasons)
      return { ...baseResult, event }
    })
  }

  /** 获取外部 AI 可复盘的一轮内部模型运行时上下文。 */
  public async inspectRuntimeContext(
    request: SelfIterationSupervisorRuntimeContextRequest
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    const generatedAt = nowIso()
    const sessionId = request.sessionId?.trim() || `runtime-context:${request.taskId}`
    const requestedBy = toNullable(request.requestedBy?.trim() || null)
    const includeSystemPrompt = request.includeSystemPrompt
      ? true
      : !isBoolean(request.includeSystemPrompt)
    const includeToolSchemas = request.includeToolSchemas
      ? true
      : !isBoolean(request.includeToolSchemas)
    const preferLiveContext = request.preferLiveContext
      ? true
      : !isBoolean(request.preferLiveContext)

    this.dependencies.workspaceRootService.setActiveRoot(sessionId, request.workspaceRoot)

    return this.dependencies.workspaceRootService.runWithSessionContext(sessionId, async () => {
      const promptFeatures = resolveToolProbePromptFeatures(request)
      const toolContextBundle = buildToolProbeContextBundle({
        dependencies: this.dependencies,
        request,
        sessionId,
        promptFeatures,
      })
      const liveContext = preferLiveContext
        ? this.dependencies.executionService.getLatestTurnContextForSourceSession(sessionId)
        : null
      const syntheticContext = liveContext
        ? null
        : await buildToolProbeSyntheticTurnContext({
            dependencies: this.dependencies,
            request,
            sessionId,
            promptFeatures,
            bundle: toolContextBundle,
          })
      const turnContext = toNullable(liveContext?.turnContext ?? syntheticContext?.turnContext)
      const source = liveContext ? 'latest-execution' : 'synthetic-probe'
      const systemPrompt = includeSystemPrompt ? toNullable(turnContext?.systemPrompt) : null
      const tools = buildRuntimeToolCatalog({
        toolRegistry: this.dependencies.toolRegistry,
        allowedTools: toolContextBundle.allowedTools,
        includeToolSchemas,
      })
      const identity = {
        taskId: request.taskId,
        workspaceRoot: request.workspaceRoot,
        runId: toNullable(request.runId),
        sessionId,
        requestedBy,
      }
      const runtime = {
        source,
        executionId: toNullable(liveContext?.execution.id),
        agentMode: request.executionProfile?.agentMode ?? 'solo',
        orchestratorMode: shouldUseOrchestrator(request.executionProfile) ? 'on' : 'off',
        orchestratorPhase: shouldUseOrchestrator(request.executionProfile)
          ? normalizeOrchestratorPhase(request.orchestratorPhase)
          : null,
        model: toNullable(turnContext?.roleRuntimeModel ?? syntheticContext?.model),
      } satisfies Pick<
        SelfIterationRuntimeContextProbeResult,
        'agentMode' | 'executionId' | 'model' | 'orchestratorMode' | 'orchestratorPhase' | 'source'
      >
      const toolsSnapshot = {
        promptFeatures,
        enabledToolCategories: toolContextBundle.enabledToolCategories,
        allowedTools: toolContextBundle.allowedTools,
        toolCount: tools.length,
        tools,
      }
      const promptSnapshot = {
        turnContext,
        systemPrompt,
        systemPromptPreview: previewText(systemPrompt),
        messages: turnContext?.messages ?? [],
        promptSegmentCount: turnContext?.promptSegments.length ?? 0,
        skippedPromptSegmentCount: turnContext?.skippedPromptSegments.length ?? 0,
        devEnvironmentContext: toNullable(turnContext?.devEnvironmentContext),
      }
      const result: SelfIterationRuntimeContextProbeResult = {
        schemaVersion: 1,
        kind: 'velaros.selfIterationRuntimeContextProbe',
        generatedAt,
        ...identity,
        ...runtime,
        ...toolsSnapshot,
        ...promptSnapshot,
        event: null,
        nextActions: [
          source === 'latest-execution'
            ? '这是内部 AI 最近一次真实发送给模型的 turn context；外部 AI 可据此复盘 prompt、工具可见性和消息历史。'
            : '当前没有可复用的真实 turn context，已用同一套运行时构建器生成 synthetic probe；如需现场复盘，请在内部 AI 运行中再次 inspect。',
          '需要验证具体工具效果时，用同一 taskId/sessionId/profile 调用 probe-tool，避免只凭静态工具说明判断。',
        ],
      }
      const event = this.eventRecorder.recordRuntimeContextEvent(request, result)
      return { ...result, event }
    })
  }

  /** 外部 AI 开始一个可审计的接管回合，获取内部视角和可执行控制面。 */
  public async takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    const intent = normalizeTakeoverIntent(request.intent)
    const runtimeContext = await this.inspectRuntimeContext({
      ...request,
      message: request.instruction,
      recordEvent: false,
    })
    const result: SelfIterationSupervisorTakeoverTurnResult = {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorTakeoverTurn',
      generatedAt: nowIso(),
      taskId: request.taskId,
      workspaceRoot: request.workspaceRoot,
      runId: runtimeContext.runId,
      sessionId: runtimeContext.sessionId,
      requestedBy: toNullable(request.requestedBy?.trim() || null),
      instruction: request.instruction,
      intent,
      observations: request.observations ?? [],
      completedActions: request.completedActions ?? [],
      runtimeContext,
      actionRoutes: buildTakeoverActionRoutes(request.taskId),
      takeoverProtocol: buildTakeoverProtocol(),
      event: null,
      nextActions: nextActionsForTakeover(intent),
    }
    const event = this.eventRecorder.recordTakeoverTurnEvent(request, result)
    return { ...result, event }
  }

}

export { SelfIterationToolProbeService }
export type { SelfIterationToolProbeServiceDependencies }
