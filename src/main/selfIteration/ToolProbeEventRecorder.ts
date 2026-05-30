import type {
  SelfIterationEventRecord,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationToolProbeResult,
} from '@shared/types'

import type { SelfIterationDomainService } from './Domain'
import { previewText } from './ToolProbePresentation'

class ToolProbeEventRecorder {
  constructor(private readonly selfIterationDomainService: SelfIterationDomainService) {}

  public recordProbeEvent(
    request: SelfIterationSupervisorProbeToolRequest,
    result: SelfIterationToolProbeResult,
    riskReasons: string[]
  ): Nullable<SelfIterationEventRecord> {
    if ((isPresent(request.recordEvent) && !request.recordEvent) || !request.runId) {
      return null
    }

    return this.selfIterationDomainService.appendEvent({
      runId: request.runId,
      kind:
        result.status === 'passed'
          ? 'verification'
          : result.status === 'blocked'
            ? 'status'
            : 'error',
      title: `Tool probe ${result.status}: ${request.toolName}`,
      summary: result.error ?? result.outputPreview ?? 'Tool probe completed.',
      payload: {
        action: 'probe-tool',
        taskId: request.taskId,
        workspaceRoot: request.workspaceRoot,
        requestedBy: toNullable(request.requestedBy),
        delivery: 'external-executed',
        toolName: request.toolName,
        args: request.args ?? {},
        status: result.status,
        visible: result.visible,
        categoryId: result.categoryId,
        permissions: result.permissions,
        promptFeatures: result.promptFeatures,
        enabledToolCategories: result.enabledToolCategories,
        allowHighRisk: result.allowHighRisk,
        riskReasons,
        outputPreview: toNullable(result.outputPreview),
        error: toNullable(result.error),
      },
    })
  }

  public recordRuntimeContextEvent(
    request: SelfIterationSupervisorRuntimeContextRequest,
    result: SelfIterationRuntimeContextProbeResult
  ): Nullable<SelfIterationEventRecord> {
    if ((isPresent(request.recordEvent) && !request.recordEvent) || !request.runId) {
      return null
    }

    return this.selfIterationDomainService.appendEvent({
      runId: request.runId,
      kind: 'trace',
      title: `Runtime context inspected: ${result.source}`,
      summary: [
        `session=${result.sessionId}`,
        `tools=${result.toolCount}`,
        `segments=${result.promptSegmentCount}`,
        `orchestrator=${result.orchestratorMode}`,
      ].join(' / '),
      payload: {
        action: 'inspect-runtime-context',
        delivery: 'external-executed',
        ...{
          taskId: request.taskId,
          workspaceRoot: request.workspaceRoot,
          requestedBy: toNullable(request.requestedBy),
        },
        ...{
          source: result.source,
          executionId: result.executionId,
          sessionId: result.sessionId,
          agentMode: result.agentMode,
          orchestratorMode: result.orchestratorMode,
          orchestratorPhase: result.orchestratorPhase,
        },
        ...{
          promptFeatures: result.promptFeatures,
          enabledToolCategories: result.enabledToolCategories,
          allowedTools: result.allowedTools,
          toolCount: result.toolCount,
          promptSegmentCount: result.promptSegmentCount,
          skippedPromptSegmentCount: result.skippedPromptSegmentCount,
          model: result.model,
          systemPromptPreview: result.systemPromptPreview,
        },
      },
    })
  }

  public recordTakeoverTurnEvent(
    request: SelfIterationSupervisorTakeoverTurnRequest,
    result: SelfIterationSupervisorTakeoverTurnResult
  ): Nullable<SelfIterationEventRecord> {
    if ((isPresent(request.recordEvent) && !request.recordEvent) || !result.runId) {
      return null
    }

    return this.selfIterationDomainService.appendEvent({
      runId: result.runId,
      kind: 'trace',
      title: `External AI takeover turn: ${result.intent}`,
      summary: previewText(result.instruction, 240),
      payload: {
        action: 'takeover-turn',
        delivery: 'external-supervisor-control',
        taskId: result.taskId,
        workspaceRoot: result.workspaceRoot,
        requestedBy: result.requestedBy,
        intent: result.intent,
        instructionPreview: previewText(result.instruction, 500),
        observations: result.observations,
        completedActions: result.completedActions,
        source: result.runtimeContext.source,
        executionId: result.runtimeContext.executionId,
        sessionId: result.sessionId,
        agentMode: result.runtimeContext.agentMode,
        orchestratorMode: result.runtimeContext.orchestratorMode,
        orchestratorPhase: result.runtimeContext.orchestratorPhase,
        toolCount: result.runtimeContext.toolCount,
        allowedTools: result.runtimeContext.allowedTools,
        actionRoutes: result.actionRoutes.map((route) => ({
          action: route.action,
          method: route.method,
          path: route.path,
        })),
      },
    })
  }
}

export { ToolProbeEventRecorder }
