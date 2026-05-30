import { AppError } from '@shared/error'
import type {
  AiManagerActionHistory,
  AiManagerActionRequest,
  AiManagerActionResult,
  AiManagerDirectiveHistory,
  AiManagerDirectiveResult,
  AiManagerManifest,
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationToolProbeResult,
} from '@shared/types'

import {
  buildAiManagerActionResult,
  buildAiManagerDirectiveResult,
  buildAiManagerManifest,
  createAiManagerActionId,
  createAiManagerDirectiveId,
} from '../aiManager/SelfIterationControlPlane'
import type { AiManagerActionStore } from '../storage/aiManager/ActionStore'
import type { AiManagerDirectiveStore } from '../storage/aiManager/DirectiveStore'

import {
  buildAiManagerActionBody,
  normalizeAiManagerAction,
  normalizeAiManagerDirective,
  resolveAiManagerAction,
  resolveAiManagerDirectiveTakeoverIntent,
} from './AppTaskServerAiManagerRequest'
import {
  optionalQueryInteger,
  optionalStringValue,
  requireQueryString,
  requireStringValue,
} from './AppTaskServerRequest'
import {
  type SelfIterationSupervisorProfileControlRoute,
  SupervisorProfileControlRoutes,
} from './AppTaskServerRoutes'
import { normalizeAbortRunRequest } from './AppTaskServerTaskRequest'

interface AppTaskServerAiManagerControlPlaneServicePort {
  takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult>
  abortRun(request: SelfIterationAbortRunRequest): SelfIterationAbortRunResult
}

interface AppTaskServerAiManagerActionRuntimePort {
  appendSupervisorMessage(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult
  inspectRuntimeContext(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationRuntimeContextProbeResult>
  probeTool(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationToolProbeResult>
  appendSupervisorApproval(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult
  appendSupervisorTurn(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult
  appendSupervisorEvaluation(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult
  appendSupervisorQualityRun(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult
  appendSupervisorProfileControl(
    url: URL,
    taskId: string,
    route: SelfIterationSupervisorProfileControlRoute,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult
  takeoverTurn(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationSupervisorTakeoverTurnResult>
}

interface AppTaskServerAiManagerControlPlaneOptions {
  service: AppTaskServerAiManagerControlPlaneServicePort
  host: string
  directiveStore: AiManagerDirectiveStore
  actionStore: AiManagerActionStore
  actionRuntime: AppTaskServerAiManagerActionRuntimePort
}

class AppTaskServerAiManagerControlPlane {
  constructor(private readonly options: AppTaskServerAiManagerControlPlaneOptions) {}

  public getManifest(): AiManagerManifest {
    return buildAiManagerManifest()
  }

  public async executeDirective(
    body: Record<string, unknown>
  ): Promise<AiManagerDirectiveResult> {
    const directive = normalizeAiManagerDirective(body)
    if (directive.target.kind !== 'self-iteration-task') {
      throw new AppError(
        'VALIDATION',
        'The current AI manager control plane supports target.kind=self-iteration-task.'
      )
    }

    const taskId = requireStringValue(directive.target.taskId, 'target.taskId')
    const workspaceRoot = requireStringValue(directive.target.workspaceRoot, 'target.workspaceRoot')
    const directiveId = createAiManagerDirectiveId()
    const takeoverIntent = resolveAiManagerDirectiveTakeoverIntent(directive.intent)
    this.options.directiveStore.recordStarted(workspaceRoot, directiveId, directive)

    try {
      const takeoverTurn = await this.options.service.takeoverTurn({
        ...directive,
        taskId,
        workspaceRoot,
        runId: toOptional(directive.target.runId),
        sessionId: toOptional(directive.target.sessionId),
        requestedBy: directive.actor?.id ?? 'external-ai',
        intent: takeoverIntent,
      })
      const result = buildAiManagerDirectiveResult(directive, takeoverTurn, { directiveId })
      this.options.directiveStore.recordCompleted(workspaceRoot, directiveId, directive, result)
      return result
    } catch (error) {
      this.options.directiveStore.recordFailed(workspaceRoot, directiveId, directive, error)
      throw error
    }
  }

  public listDirectives(url: URL): AiManagerDirectiveHistory {
    return this.options.directiveStore.listHistory(requireQueryString(url, 'workspaceRoot'), {
      limit: optionalQueryInteger(url, 'limit', 1),
      taskId: optionalStringValue(url.searchParams.get('taskId'), 'taskId'),
      actorId: optionalStringValue(url.searchParams.get('actorId'), 'actorId'),
    })
  }

  public async executeAction(body: Record<string, unknown>): Promise<AiManagerActionResult> {
    const request = normalizeAiManagerAction(body)
    if (request.target.kind !== 'self-iteration-task') {
      throw new AppError(
        'VALIDATION',
        'The current AI manager action gateway supports target.kind=self-iteration-task.'
      )
    }

    const taskId = requireStringValue(request.target.taskId, 'target.taskId')
    const workspaceRoot = requireStringValue(request.target.workspaceRoot, 'target.workspaceRoot')
    const action = resolveAiManagerAction(request)
    const actionId = createAiManagerActionId()
    this.options.actionStore.recordStarted(workspaceRoot, actionId, request, action)

    try {
      const output = await this.executeSelfIterationAction(workspaceRoot, taskId, action, request)
      const result = buildAiManagerActionResult(request, {
        actionId,
        action,
        outputKind: output.kind,
        output: output.value,
        nextActions: output.nextActions,
      })
      this.options.actionStore.recordCompleted(workspaceRoot, actionId, request, result)
      return result
    } catch (error) {
      this.options.actionStore.recordFailed(workspaceRoot, actionId, request, action, error)
      throw error
    }
  }

  public listActions(url: URL): AiManagerActionHistory {
    return this.options.actionStore.listHistory(requireQueryString(url, 'workspaceRoot'), {
      limit: optionalQueryInteger(url, 'limit', 1),
      taskId: optionalStringValue(url.searchParams.get('taskId'), 'taskId'),
      actorId: optionalStringValue(url.searchParams.get('actorId'), 'actorId'),
      directiveId: optionalStringValue(url.searchParams.get('directiveId'), 'directiveId'),
    })
  }

  private async executeSelfIterationAction(
    workspaceRoot: string,
    taskId: string,
    action: SelfIterationSupervisorControlAction,
    request: AiManagerActionRequest
  ): Promise<{ kind: string; value: unknown; nextActions: string[] }> {
    const url = new URL(
      `/ai-manager/actions?workspaceRoot=${encodeURIComponent(workspaceRoot)}`,
      `http://${this.options.host}`
    )
    const body = buildAiManagerActionBody(request)

    switch (action) {
      case 'abort-run': {
        const abort = this.options.service.abortRun(normalizeAbortRunRequest(body))
        return { kind: abort.kind, value: abort, nextActions: abort.nextActions }
      }
      case 'append-message': {
        const control = this.options.actionRuntime.appendSupervisorMessage(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'inspect-runtime-context': {
        const runtimeContext = await this.options.actionRuntime.inspectRuntimeContext(
          url,
          taskId,
          body
        )
        return {
          kind: runtimeContext.kind,
          value: runtimeContext,
          nextActions: runtimeContext.nextActions,
        }
      }
      case 'probe-tool': {
        const probe = await this.options.actionRuntime.probeTool(url, taskId, body)
        return { kind: probe.kind, value: probe, nextActions: probe.nextActions }
      }
      case 'provide-approval': {
        const control = this.options.actionRuntime.appendSupervisorApproval(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'record-supervisor-turn': {
        const control = this.options.actionRuntime.appendSupervisorTurn(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'record-supervisor-evaluation': {
        const control = this.options.actionRuntime.appendSupervisorEvaluation(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'run-quality': {
        const control = this.options.actionRuntime.appendSupervisorQualityRun(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'set-execution-profile': {
        const control = this.options.actionRuntime.appendSupervisorProfileControl(
          url,
          taskId,
          SupervisorProfileControlRoutes[0],
          body
        )
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'set-permission-profile': {
        const control = this.options.actionRuntime.appendSupervisorProfileControl(
          url,
          taskId,
          SupervisorProfileControlRoutes[1],
          body
        )
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'set-plugin-profile': {
        const control = this.options.actionRuntime.appendSupervisorProfileControl(
          url,
          taskId,
          SupervisorProfileControlRoutes[2],
          body
        )
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'takeover-turn': {
        const takeoverTurn = await this.options.actionRuntime.takeoverTurn(url, taskId, body)
        return {
          kind: takeoverTurn.kind,
          value: takeoverTurn,
          nextActions: takeoverTurn.nextActions,
        }
      }
    }
  }
}

export { AppTaskServerAiManagerControlPlane }
export type {
  AppTaskServerAiManagerActionRuntimePort,
  AppTaskServerAiManagerControlPlaneServicePort,
}
