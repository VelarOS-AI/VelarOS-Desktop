import { AppError } from '@shared/error'
import type {
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationToolProbeResult,
} from '@shared/types'

import { optionalAiManagerTakeoverIntent } from './AppTaskServerAiManagerRequest'
import {
  optionalBooleanValue,
  optionalJsonObjectValue,
  optionalQueryInteger,
  optionalStringArrayValue,
  optionalStringValue,
  optionalTypedPlainObjectValue,
  requireQueryString,
  requireStringValue,
} from './AppTaskServerRequest'
import type { AppTaskServerRuntimeDelivery } from './AppTaskServerRuntimeDelivery'

interface AppTaskServerSupervisorRuntimeGatewayServicePort {
  getSupervisorEventStream(
    request: SelfIterationSupervisorEventStreamRequest
  ): SelfIterationSupervisorEventStream
  probeTool(request: SelfIterationSupervisorProbeToolRequest): Promise<SelfIterationToolProbeResult>
  inspectRuntimeContext(
    request: SelfIterationSupervisorRuntimeContextRequest
  ): Promise<SelfIterationRuntimeContextProbeResult>
  takeoverTurn(
    request: SelfIterationSupervisorTakeoverTurnRequest
  ): Promise<SelfIterationSupervisorTakeoverTurnResult>
}

interface AppTaskServerSupervisorRuntimeGatewayOptions {
  service: AppTaskServerSupervisorRuntimeGatewayServicePort
  runtimeDelivery: AppTaskServerRuntimeDelivery
}

class AppTaskServerSupervisorRuntimeGateway {
  constructor(private readonly options: AppTaskServerSupervisorRuntimeGatewayOptions) {}

  public readEventStream(url: URL, taskId: string): SelfIterationSupervisorEventStream {
    const workspaceRoot = requireQueryString(url, 'workspaceRoot')
    const status = this.options.runtimeDelivery.readTaskStatusIfAvailable(workspaceRoot, taskId)
    const ledgerSnapshotRequest = status?.runner.ledgerSnapshotRequest
    const querySessionId = optionalStringValue(url.searchParams.get('sessionId'), 'sessionId')
    const queryRunId = optionalStringValue(url.searchParams.get('runId'), 'runId')
    const sessionId =
      querySessionId ??
      toNullable(ledgerSnapshotRequest?.sessionId) ??
      toNullable(status?.runner.sessionId)
    const runId =
      queryRunId ?? toNullable(ledgerSnapshotRequest?.runId) ?? toNullable(status?.runner.runId)

    const afterEventCreatedAt = optionalQueryInteger(url, 'afterEventCreatedAt', 0)
    const eventLimit = optionalQueryInteger(url, 'eventLimit', 1)
    const runLimit = optionalQueryInteger(url, 'runLimit', 1)
    const requestEnvelope: SelfIterationSupervisorEventStreamRequest = {
      taskId,
      workspaceRoot,
      sessionId: toOptional(sessionId),
      runId: toOptional(runId),
      afterEventCreatedAt: toOptional(afterEventCreatedAt),
      eventLimit: toOptional(eventLimit),
      runLimit: toOptional(runLimit),
    }

    return this.options.service.getSupervisorEventStream(requestEnvelope)
  }

  public async probeTool(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationToolProbeResult> {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const taskStatus = this.options.runtimeDelivery.readTaskStatusIfAvailable(
      workspaceRoot,
      taskId
    )
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const toolName = requireStringValue(body.toolName ?? body.tool, 'toolName')
    const runId = optionalStringValue(body.runId, 'runId') ?? toNullable(taskStatus?.runner.runId)
    const sessionId =
      optionalStringValue(body.sessionId, 'sessionId') ?? toNullable(taskStatus?.runner.sessionId)
    const allowHighRisk = optionalBooleanValue(body.allowHighRisk, 'allowHighRisk')
    const recordEvent = optionalBooleanValue(body.recordEvent, 'recordEvent')
    const args = optionalJsonObjectValue(body.args, 'args') ?? {}
    const executionProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorProbeToolRequest['executionProfile']
    >(
      body.executionProfile,
      'executionProfile'
    )
    const pluginProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorProbeToolRequest['pluginProfile']
    >(
      body.pluginProfile,
      'pluginProfile'
    )
    const permissionProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorProbeToolRequest['permissionProfile']
    >(
      body.permissionProfile,
      'permissionProfile'
    )
    const probeRequest: SelfIterationSupervisorProbeToolRequest = {
      taskId,
      workspaceRoot,
      runId: toOptional(runId),
      sessionId: toOptional(sessionId),
      requestedBy,
      toolName,
      args,
      executionProfile: toOptional(executionProfile),
      pluginProfile: toOptional(pluginProfile),
      permissionProfile: toOptional(permissionProfile),
      allowHighRisk: toOptional(allowHighRisk),
      recordEvent: toOptional(recordEvent),
    }

    return this.options.service.probeTool(probeRequest)
  }

  public async inspectRuntimeContext(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const taskStatus = this.options.runtimeDelivery.readTaskStatusIfAvailable(
      workspaceRoot,
      taskId
    )
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const runId = optionalStringValue(body.runId, 'runId') ?? toNullable(taskStatus?.runner.runId)
    const sessionId =
      optionalStringValue(body.sessionId, 'sessionId') ?? toNullable(taskStatus?.runner.sessionId)
    const executionProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorRuntimeContextRequest['executionProfile']
    >(
      body.executionProfile,
      'executionProfile'
    )
    const pluginProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorRuntimeContextRequest['pluginProfile']
    >(
      body.pluginProfile,
      'pluginProfile'
    )
    const permissionProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorRuntimeContextRequest['permissionProfile']
    >(
      body.permissionProfile,
      'permissionProfile'
    )
    const messages = optionalWhenLazy((isArray(body.messages)), () => (body.messages as SelfIterationSupervisorRuntimeContextRequest['messages']))
    const inspectRequest: SelfIterationSupervisorRuntimeContextRequest = {
      taskId,
      workspaceRoot,
      runId: toOptional(runId),
      sessionId: toOptional(sessionId),
      requestedBy,
      message: toOptional(
        optionalStringValue(body.message, 'message') ?? taskStatus?.request.objective
      ),
      messages: toOptional(messages),
      executionProfile: toOptional(executionProfile),
      pluginProfile: toOptional(pluginProfile),
      permissionProfile: toOptional(permissionProfile),
      orchestratorPhase: toOptional(
        optionalStringValue(
          body.orchestratorPhase,
          'orchestratorPhase'
        ) as SelfIterationSupervisorRuntimeContextRequest['orchestratorPhase']
      ),
      includeSystemPrompt: toOptional(
        optionalBooleanValue(body.includeSystemPrompt, 'includeSystemPrompt')
      ),
      includeToolSchemas: toOptional(
        optionalBooleanValue(body.includeToolSchemas, 'includeToolSchemas')
      ),
      preferLiveContext: toOptional(
        optionalBooleanValue(body.preferLiveContext, 'preferLiveContext')
      ),
      recordEvent: toOptional(optionalBooleanValue(body.recordEvent, 'recordEvent')),
    }

    return this.options.service.inspectRuntimeContext(inspectRequest)
  }

  public async takeoverTurn(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const taskStatus = this.options.runtimeDelivery.readTaskStatusIfAvailable(
      workspaceRoot,
      taskId
    )
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const runId = optionalStringValue(body.runId, 'runId') ?? toNullable(taskStatus?.runner.runId)
    const sessionId =
      optionalStringValue(body.sessionId, 'sessionId') ?? toNullable(taskStatus?.runner.sessionId)
    const instruction =
      optionalStringValue(body.instruction, 'instruction') ??
      optionalStringValue(body.message, 'message')
    if (!instruction) {
      throw new AppError('VALIDATION', 'instruction or message is required.')
    }

    const executionProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorTakeoverTurnRequest['executionProfile']
    >(
      body.executionProfile,
      'executionProfile'
    )
    const pluginProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorTakeoverTurnRequest['pluginProfile']
    >(
      body.pluginProfile,
      'pluginProfile'
    )
    const permissionProfile = optionalTypedPlainObjectValue<
      SelfIterationSupervisorTakeoverTurnRequest['permissionProfile']
    >(
      body.permissionProfile,
      'permissionProfile'
    )
    const messages = optionalWhenLazy((isArray(body.messages)), () => (body.messages as SelfIterationSupervisorTakeoverTurnRequest['messages']))
    const intent = optionalAiManagerTakeoverIntent(optionalStringValue(body.intent, 'intent'))
    const takeoverRequest: SelfIterationSupervisorTakeoverTurnRequest = {
      taskId,
      workspaceRoot,
      runId: toOptional(runId),
      sessionId: toOptional(sessionId),
      requestedBy,
      instruction,
      intent: toOptional(intent),
      observations: optionalStringArrayValue(body.observations, 'observations'),
      completedActions: optionalStringArrayValue(body.completedActions, 'completedActions'),
      messages: toOptional(messages),
      executionProfile: toOptional(executionProfile),
      pluginProfile: toOptional(pluginProfile),
      permissionProfile: toOptional(permissionProfile),
      orchestratorPhase: toOptional(
        optionalStringValue(
          body.orchestratorPhase,
          'orchestratorPhase'
        ) as SelfIterationSupervisorTakeoverTurnRequest['orchestratorPhase']
      ),
      includeSystemPrompt: toOptional(
        optionalBooleanValue(body.includeSystemPrompt, 'includeSystemPrompt')
      ),
      includeToolSchemas: toOptional(
        optionalBooleanValue(body.includeToolSchemas, 'includeToolSchemas')
      ),
      preferLiveContext: toOptional(
        optionalBooleanValue(body.preferLiveContext, 'preferLiveContext')
      ),
      recordEvent: toOptional(optionalBooleanValue(body.recordEvent, 'recordEvent')),
    }

    return this.options.service.takeoverTurn(takeoverRequest)
  }
}

export { AppTaskServerSupervisorRuntimeGateway }
export type { AppTaskServerSupervisorRuntimeGatewayServicePort }
