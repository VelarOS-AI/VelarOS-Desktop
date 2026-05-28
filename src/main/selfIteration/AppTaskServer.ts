import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'
import type {
  AiManagerActionHistory,
  AiManagerActionRequest,
  AiManagerActionResult,
  AiManagerActor,
  AiManagerDirectiveHistory,
  AiManagerDirectiveRequest,
  AiManagerDirectiveResult,
  AiManagerManifest,
  ChatDevSessionUpsertEvent,
  ExecutionProvideInputRequest,
  ExecutionRecord,
  ExecutionResolveConfirmationRequest,
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorAppendMessageRequest,
  SelfIterationSupervisorApprovalDecision,
  SelfIterationSupervisorApprovalRiskLevel,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorProvideApprovalRequest,
  SelfIterationSupervisorQualityStatus,
  SelfIterationSupervisorRecordEvaluationRequest,
  SelfIterationSupervisorRecordTurnRequest,
  SelfIterationSupervisorRunQualityRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorSetExecutionProfileRequest,
  SelfIterationSupervisorSetPermissionProfileRequest,
  SelfIterationSupervisorSetPluginProfileRequest,
  SelfIterationSupervisorTakeoverIntent,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskQualityPolicy,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationTaskRunPreparationRequest,
  SelfIterationTaskStatus,
  SelfIterationToolProbeResult,
} from '@shared/types'

import {
  buildAiManagerActionResult,
  buildAiManagerDirectiveResult,
  buildAiManagerManifest,
  createAiManagerActionId,
  createAiManagerDirectiveId,
  DefaultAiManagerActor,
} from '../aiManager/SelfIterationControlPlane'
import { env } from '../env/schema'
import { typedIpc } from '../ipc/TypedIpc'
import { AiManagerActionStore } from '../storage/aiManager/ActionStore'
import { AiManagerDirectiveStore } from '../storage/aiManager/DirectiveStore'

import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'
import { createSelfIterationTaskId } from './TaskGateway'

const DefaultSelfIterationAppGatewayHost = '127.0.0.1'
const DefaultSelfIterationAppGatewayPort = 8788
const MaxJsonBodyBytes = 1024 * 1024
const MessagePreviewMaxLength = 240
const TakeoverIntents = ['inspect', 'act', 'verify', 'repair', 'promote', 'handoff'] as const
const AiManagerActorKinds = ['external-ai', 'internal-ai', 'voice-user', 'human', 'system'] as const
const AiManagerDirectiveIntents = [
  'inspect',
  'act',
  'verify',
  'repair',
  'promote',
  'handoff',
  'configure',
  'monitor',
] as const
const AiManagerSelfIterationActions: readonly SelfIterationSupervisorControlAction[] = [
  'abort-run',
  'append-message',
  'inspect-runtime-context',
  'probe-tool',
  'provide-approval',
  'record-supervisor-turn',
  'record-supervisor-evaluation',
  'run-quality',
  'set-execution-profile',
  'set-permission-profile',
  'set-plugin-profile',
  'takeover-turn',
]
const SelfIterationTaskModes = ['analyze', 'edit', 'verify', 'repair', 'full-loop'] as const satisfies ReadonlyArray<SelfIterationTaskRequest['mode']>
const SelfIterationTaskQualityPolicies = ['changed', 'focused', 'full'] as const satisfies ReadonlyArray<SelfIterationTaskRequest['qualityPolicy']>
const SelfIterationSnapshotScopes = ['session', 'workspace'] as const satisfies ReadonlyArray<SelfIterationRunEventTailRequest['scope']>
const log = logRuntime.tag('SelfIterationAppTaskServer')

type SelfIterationSupervisorProfileControlAction = Exclude<
  SelfIterationSupervisorControlAction,
  | 'abort-run'
  | 'append-message'
  | 'inspect-runtime-context'
  | 'provide-approval'
  | 'record-supervisor-evaluation'
  | 'record-supervisor-turn'
  | 'run-quality'
  | 'takeover-turn'
>

type SelfIterationSupervisorProfileControlRequest =
  | SelfIterationSupervisorSetExecutionProfileRequest
  | SelfIterationSupervisorSetPermissionProfileRequest
  | SelfIterationSupervisorSetPluginProfileRequest

interface SelfIterationSupervisorProfileControlRoute {
  action: SelfIterationSupervisorProfileControlAction
  pathSegment: string
  title: string
  summary: string
  profileKind: 'execution' | 'permission' | 'plugin'
}

interface SelfIterationSupervisorRuntimeDelivery {
  execution: Nullable<ExecutionRecord>
  skippedReason: Nullable<string>
}

const SupervisorProfileControlRoutes: SelfIterationSupervisorProfileControlRoute[] = [
  {
    action: 'set-execution-profile',
    pathSegment: 'execution-profile',
    title: 'Supervisor execution profile updated',
    summary: 'Execution profile recorded for the supervised task.',
    profileKind: 'execution',
  },
  {
    action: 'set-permission-profile',
    pathSegment: 'permission-profile',
    title: 'Supervisor permission profile updated',
    summary: 'Permission profile recorded for the supervised task.',
    profileKind: 'permission',
  },
  {
    action: 'set-plugin-profile',
    pathSegment: 'plugin-profile',
    title: 'Supervisor plugin profile updated',
    summary: 'Plugin profile recorded for the supervised task.',
    profileKind: 'plugin',
  },
]

function profileControlRuntimeSkippedReason(
  route: SelfIterationSupervisorProfileControlRoute
): string {
  switch (route.profileKind) {
    case 'execution':
      return 'Execution profile changes are applied when the next internal AI runner is dispatched; the active model loop cannot be safely hot-swapped.'
    case 'permission':
      return 'Permission profile changes are applied to the next internal AI runner; active tool confirmations keep their current execution policy.'
    case 'plugin':
      return 'Plugin profile changes are applied to the next internal AI runner prompt/tool snapshot; active tool exposure is not hot-swapped.'
  }
}

interface SelfIterationAppTaskServerServicePort {
  buildTaskGatewayPlan(request: SelfIterationTaskRequest): SelfIterationTaskGatewayPlan
  prepareTaskRun(
    request: SelfIterationTaskRequest,
    options?: {
      taskId?: string
      sessionId?: string
    }
  ): SelfIterationTaskRunPreparation
  executeTaskRun(
    request: SelfIterationTaskExecutionRequest
  ): Promise<SelfIterationTaskExecutionResult>
  provideExecutionInput(request: ExecutionProvideInputRequest): ExecutionRecord
  resolveExecutionConfirmation(request: ExecutionResolveConfirmationRequest): ExecutionRecord
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
  getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail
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
  abortRun(request: SelfIterationAbortRunRequest): SelfIterationAbortRunResult
}

interface SelfIterationAppTaskServerOptions {
  enabled: boolean
  host: string
  port: number
}

type SelfIterationAppTaskServerState =
  | {
      status: 'disabled' | 'stopped'
      host: string
      port: number
      url: null
    }
  | {
      status: 'listening'
      host: string
      port: number
      url: string
    }

function parsePort(value: string, fallback: number): number {
  const port = Number(value)
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : fallback
}

function createSelfIterationAppTaskServerOptionsFromEnv(): SelfIterationAppTaskServerOptions {
  const mode = env.VELAROS_SELF_ITERATION_APP_GATEWAY.trim().toLowerCase()
  const explicitEnabled = mode === '1' || mode === 'true' || mode === 'on' || mode === 'yes'
  const explicitDisabled = mode === '0' || mode === 'false' || mode === 'off' || mode === 'no'
  const enabled = !explicitDisabled && (explicitEnabled || env.NODE_ENV === 'development')

  return {
    enabled,
    host: env.VELAROS_SELF_ITERATION_APP_GATEWAY_HOST.trim() || DefaultSelfIterationAppGatewayHost,
    port: parsePort(
      env.VELAROS_SELF_ITERATION_APP_GATEWAY_PORT,
      DefaultSelfIterationAppGatewayPort
    ),
  }
}

function jsonResponse(response: ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(`${JSON.stringify(body, null, 2)}\n`)
}

function statusCodeForError(error: AppError): number {
  switch (error.code) {
    case 'VALIDATION':
      return 400
    case 'NOT_FOUND':
      return 404
    default:
      return 500
  }
}

function methodNotAllowed(response: ServerResponse, allowedMethods: string[]): void {
  response.writeHead(405, {
    allow: allowedMethods.join(', '),
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
  })
  response.end(
    `${JSON.stringify(
      {
        ok: false,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: `Expected ${allowedMethods.join(' or ')}.`,
        },
      },
      null,
      2
    )}\n`
  )
}

function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, rejectBody) => {
    let size = 0
    const chunks: Buffer[] = []

    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MaxJsonBodyBytes) {
        rejectBody(new AppError('VALIDATION', 'JSON body exceeds 1 MiB.'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })

    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf-8').trim()
        const value = raw ? JSON.parse(raw) : {}
        if (!isPlainObject(value)) {
          rejectBody(new AppError('VALIDATION', 'JSON request body must be an object.'))
          return
        }
        resolveBody(value)
      } catch (error) {
        log.warn('invalid self-iteration app gateway JSON request body', {
          error: AppError.getMessage(error),
        })
        rejectBody(new AppError('VALIDATION', 'Invalid JSON request body.', error))
      }
    })

    request.on('error', rejectBody)
  })
}

function requireQueryString(url: URL, key: string): string {
  const value = url.searchParams.get(key)?.trim()
  if (!value) {
    throw new AppError('VALIDATION', `Query parameter "${key}" is required.`)
  }
  return value
}

function optionalQueryInteger(url: URL, key: string, minimum: number): Nullable<number> {
  const raw = optionalStringValue(url.searchParams.get(key), key)
  if (!raw) return null

  const value = Number(raw)
  if (!Number.isInteger(value) || value < minimum) {
    throw new AppError('VALIDATION', `Query parameter "${key}" must be an integer >= ${minimum}.`)
  }
  return value
}

function requireStringValue(value: unknown, field: string): string {
  if (!isString(value) || value.trim().isEmpty) {
    throw new AppError('VALIDATION', `${field} must be a non-empty string.`)
  }
  return value.trim()
}

function optionalStringValue(value: unknown, field: string): Nullable<string> {
  if (!isPresent(value)) return null
  if (!isString(value)) {
    throw new AppError('VALIDATION', `${field} must be a string when provided.`)
  }
  const trimmed = value.trim()
  return trimmed.isEmpty ? null : trimmed
}

function optionalBooleanValue(value: unknown, field: string): Nullable<boolean> {
  if (!isPresent(value)) return null
  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `${field} must be a boolean when provided.`)
  }
  return value
}

function requireBooleanValue(value: unknown, field: string): boolean {
  if (!isBoolean(value)) {
    throw new AppError('VALIDATION', `${field} must be a boolean.`)
  }
  return value
}

function optionalNumberValue(value: unknown, field: string): Nullable<number> {
  if (!isPresent(value)) return null
  if (!isFiniteNumber(value)) {
    throw new AppError('VALIDATION', `${field} must be a finite number when provided.`)
  }
  return value
}

function requireNumberValue(value: unknown, field: string): number {
  if (!isFiniteNumber(value)) {
    throw new AppError('VALIDATION', `${field} must be a finite number.`)
  }
  return value
}

function requirePlainObjectValue(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new AppError('VALIDATION', `${field} must be an object.`)
  }
  return value
}

function optionalPlainObjectValue(
  value: unknown,
  field: string
): Nullable<Record<string, unknown>> {
  if (!isPresent(value)) return null
  return requirePlainObjectValue(value, field)
}

function optionalTypedPlainObjectValue<T>(value: unknown, field: string): Nullable<T> {
  const objectValue = optionalPlainObjectValue(value, field)
  return objectValue as Nullable<T>
}

function parseJsonObjectStringValue(value: string, field: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value)
    if (!isPlainObject(parsed)) {
      throw new AppError('VALIDATION', `${field} JSON string must decode to an object.`)
    }
    return parsed
  } catch (error) {
    if (error instanceof AppError) throw error
    throw new AppError('VALIDATION', `${field} must be an object or a JSON object string.`, error)
  }
}

function optionalJsonObjectValue(
  value: unknown,
  field: string
): Nullable<Record<string, unknown>> {
  if (!isPresent(value)) return null
  if (isString(value)) {
    const trimmed = value.trim()
    return trimmed.isEmpty ? null : parseJsonObjectStringValue(trimmed, field)
  }
  return requirePlainObjectValue(value, field)
}

function optionalStringArrayValue(value: unknown, field: string): string[] {
  if (!isPresent(value)) return []
  if (!isArray(value)) {
    throw new AppError('VALIDATION', `${field} must be an array when provided.`)
  }
  return value.map((item, index) => requireStringValue(item, `${field}[${index}]`))
}

function requireStringEnumValue<T extends string>(
  value: unknown,
  field: string,
  allowedValues: readonly T[]
): T {
  const text = requireStringValue(value, field)
  const matched = allowedValues.find((allowed) => allowed === text)
  if (!matched) {
    throw new AppError('VALIDATION', `${field} must be one of ${allowedValues.join(', ')}.`)
  }
  return matched
}

function optionalStringEnumValue<T extends string>(
  value: unknown,
  field: string,
  allowedValues: readonly T[]
): Nullable<T> {
  if (!isPresent(value)) return null
  return requireStringEnumValue(value, field, allowedValues)
}

function messagePreview(message: string): string {
  return message.length > MessagePreviewMaxLength
    ? `${message.slice(0, MessagePreviewMaxLength)}...[truncated]`
    : message
}

function summarizeRuntimeExecution(execution: ExecutionRecord): Record<string, unknown> {
  return {
    executionId: execution.id,
    sourceSessionId: execution.sourceSessionId,
    status: execution.status,
    roleId: execution.roleId,
    currentTaskId: execution.currentTaskId,
    awaitingConfirmation: execution.awaitingConfirmation,
    awaitingInput: execution.awaitingInput,
  }
}

function notFoundAppError(error: unknown): Nullable<AppError> {
  const appError = AppError.from(error)
  return appError.code === 'NOT_FOUND' ? appError : null
}

function matchTaskId(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskAppendMessage(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/append-message$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskToolProbe(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/tool-probe$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskRuntimeContext(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/runtime-context$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskTakeoverTurn(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/takeover-turn$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskApproval(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/approval$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskQuality(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/quality$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskSupervisorTurn(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/supervisor-turn$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskSupervisorEvaluation(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/supervisor-evaluation$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskSupervisorEvents(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)\/supervisor-events$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskProfileControl(pathname: string): Nullable<{
  taskId: string
  route: SelfIterationSupervisorProfileControlRoute
}> {
  const match = /^\/tasks\/([^/]+)\/([^/]+)$/.exec(pathname)
  if (!match) return null

  const encodedTaskId = match[1]
  const pathSegment = match[2]
  const route = SupervisorProfileControlRoutes.find((item) => item.pathSegment === pathSegment)
  if (!encodedTaskId || !route) return null

  try {
    return {
      taskId: decodeURIComponent(encodedTaskId),
      route,
    }
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function normalizeExecutionRequest(
  body: Record<string, unknown>
): SelfIterationTaskExecutionRequest {
  const maybeRequest = body.request
  const request = requireSelfIterationTaskRequest(
    isPlainObject(maybeRequest) ? maybeRequest : body,
    'request'
  )

  return {
    request,
    taskId: toOptional(optionalStringValue(body.taskId, 'taskId')),
    sessionId: toOptional(optionalStringValue(body.sessionId, 'sessionId')),
    timeoutMs: toOptional(optionalNumberValue(body.timeoutMs, 'timeoutMs')),
  }
}

function normalizePreparationRequest(
  body: Record<string, unknown>
): SelfIterationTaskRunPreparationRequest {
  const maybeRequest = body.request
  const request = requireSelfIterationTaskRequest(
    isPlainObject(maybeRequest) ? maybeRequest : body,
    'request'
  )

  return {
    request,
    taskId: toOptional(optionalStringValue(body.taskId, 'taskId')),
    sessionId: toOptional(optionalStringValue(body.sessionId, 'sessionId')),
  }
}

function requireSelfIterationTaskRequest(value: unknown, field: string): SelfIterationTaskRequest {
  const record = requirePlainObjectValue(value, field)
  const request: SelfIterationTaskRequest = {
    objective: requireStringValue(record.objective, `${field}.objective`),
    mode: requireStringEnumValue(record.mode, `${field}.mode`, SelfIterationTaskModes),
    workspaceRoot: requireStringValue(record.workspaceRoot, `${field}.workspaceRoot`),
    maxRounds: requireNumberValue(record.maxRounds, `${field}.maxRounds`),
    qualityPolicy: requireStringEnumValue(
      record.qualityPolicy,
      `${field}.qualityPolicy`,
      SelfIterationTaskQualityPolicies
    ),
    allowPromotion: requireBooleanValue(record.allowPromotion, `${field}.allowPromotion`),
  }

  const targetBranch = optionalStringValue(record.targetBranch, `${field}.targetBranch`)
  if (targetBranch) request.targetBranch = targetBranch

  const requiredEvidence = optionalStringArrayValue(
    record.requiredEvidence,
    `${field}.requiredEvidence`
  )
  if (!requiredEvidence.isEmpty) {
    request.requiredEvidence = requiredEvidence as SelfIterationTaskRequest['requiredEvidence']
  }

  const executionProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['executionProfile']>(
    record.executionProfile,
    `${field}.executionProfile`
  )
  if (executionProfile) request.executionProfile = executionProfile

  const pluginProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['pluginProfile']>(
    record.pluginProfile,
    `${field}.pluginProfile`
  )
  if (pluginProfile) request.pluginProfile = pluginProfile

  const permissionProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['permissionProfile']>(
    record.permissionProfile,
    `${field}.permissionProfile`
  )
  if (permissionProfile) request.permissionProfile = permissionProfile

  const supervisorProfile = optionalTypedPlainObjectValue<SelfIterationTaskRequest['supervisorProfile']>(
    record.supervisorProfile,
    `${field}.supervisorProfile`
  )
  if (supervisorProfile) request.supervisorProfile = supervisorProfile

  return request
}

function normalizeRunEventTailRequest(body: Record<string, unknown>): SelfIterationRunEventTailRequest {
  return {
    sessionId: requireStringValue(body.sessionId, 'sessionId'),
    workspaceRoot: requireStringValue(body.workspaceRoot, 'workspaceRoot'),
    runId: toOptional(optionalStringValue(body.runId, 'runId')),
    eventLimit: toOptional(optionalNumberValue(body.eventLimit, 'eventLimit')),
    runLimit: toOptional(optionalNumberValue(body.runLimit, 'runLimit')),
    scope: toOptional(optionalStringEnumValue(body.scope, 'scope', SelfIterationSnapshotScopes)),
    afterEventCreatedAt: toOptional(
      optionalNumberValue(body.afterEventCreatedAt, 'afterEventCreatedAt')
    ),
  }
}

function normalizeAbortRunRequest(body: Record<string, unknown>): SelfIterationAbortRunRequest {
  return {
    runId: requireStringValue(body.runId, 'runId'),
    workspaceRoot: requireStringValue(body.workspaceRoot, 'workspaceRoot'),
    reason: toOptional(optionalStringValue(body.reason, 'reason')),
    requestedBy: toOptional(optionalStringValue(body.requestedBy, 'requestedBy')),
  }
}

function createGatewayDevSessionId(taskId: string): string {
  return `session-${taskId}`
}

function withGatewayTaskIdentity(
  request: SelfIterationTaskExecutionRequest
): SelfIterationTaskExecutionRequest {
  const taskId = request.taskId ?? createSelfIterationTaskId()
  return {
    ...request,
    taskId,
    sessionId: request.sessionId ?? createGatewayDevSessionId(taskId),
  }
}

function withGatewayPreparationIdentity(
  request: SelfIterationTaskRunPreparationRequest
): SelfIterationTaskRunPreparationRequest {
  const taskId = request.taskId ?? createSelfIterationTaskId()
  return {
    ...request,
    taskId,
    sessionId: request.sessionId ?? createGatewayDevSessionId(taskId),
  }
}

function basenameFromPath(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

function truncateTitleText(text: string, maxLength: number): string {
  const normalized = text.trim().replace(/\s+/g, ' ')
  if (normalized.length <= maxLength) {
    return normalized
  }

  return `${normalized.slice(0, maxLength - 3)}...`
}

function buildGatewayDevSessionTitle(request: SelfIterationTaskRequest): string {
  const workspaceName = basenameFromPath(request.workspaceRoot)
  const objective = truncateTitleText(request.objective, 56)
  return objective ? `${workspaceName}: ${objective}` : `Dev Session: ${workspaceName}`
}

class SelfIterationAppTaskServer {
  private server: Nullable<Server> = null
  private actualPort: Nullable<number> = null

  constructor(
    private readonly service: SelfIterationAppTaskServerServicePort,
    private readonly options: SelfIterationAppTaskServerOptions = createSelfIterationAppTaskServerOptionsFromEnv(),
    private readonly artifactStore = new SelfIterationTaskArtifactStore(),
    private readonly aiManagerDirectiveStore = new AiManagerDirectiveStore(),
    private readonly aiManagerActionStore = new AiManagerActionStore()
  ) {}

  public get enabled(): boolean {
    return this.options.enabled
  }

  public get state(): SelfIterationAppTaskServerState {
    if (!this.options.enabled) {
      return {
        status: 'disabled',
        host: this.options.host,
        port: this.options.port,
        url: null,
      }
    }

    if (!this.server || !this.actualPort) {
      return {
        status: 'stopped',
        host: this.options.host,
        port: this.options.port,
        url: null,
      }
    }

    return {
      status: 'listening',
      host: this.options.host,
      port: this.actualPort,
      url: `http://${this.options.host}:${this.actualPort}`,
    }
  }

  private broadcastDevSessionUpsert(input: {
    request: SelfIterationTaskRequest
    taskId: string
    sessionId: string
    runId?: LooseOptional<string>
    isStreaming: boolean
  }): void {
    const payload: ChatDevSessionUpsertEvent = {
      sessionId: input.sessionId,
      title: buildGatewayDevSessionTitle(input.request),
      objective: input.request.objective,
      workspaceRoot: input.request.workspaceRoot,
      taskId: input.taskId,
      runId: toNullable(input.runId),
      createdAt: Date.now(),
      activate: true,
      isStreaming: input.isStreaming,
    }
    this.sendToAllWindows(IpcChannel.Chat_DevSessionUpsert, payload)
  }

  private sendToAllWindows<C extends IpcEventChannel>(
    channel: C,
    payload: IpcEventPayload<C>
  ): void {
    const windows = isFunction(BrowserWindow?.getAllWindows) ? BrowserWindow.getAllWindows() : []
    for (const window of windows) {
      if (!window.isDestroyed()) {
        typedIpc.renderer.send(window.webContents, channel, payload)
      }
    }
  }

  public async start(): Promise<SelfIterationAppTaskServerState> {
    if (!this.options.enabled || this.server) {
      return this.state
    }

    const server = createServer((request, response) => {
      void this.handleRequest(request, response).catch((error) => {
        const appError = AppError.from(error)
        jsonResponse(response, statusCodeForError(appError), {
          ok: false,
          error: {
            code: appError.code,
            message: appError.message,
          },
        })
      })
    })

    await new Promise<void>((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(this.options.port, this.options.host, () => {
        const address = server.address()
        this.actualPort = isObject(address) ? address.port : this.options.port
        resolveListen()
      })
    })

    this.server = server
    return this.state
  }

  public async stop(): Promise<void> {
    const server = this.server
    this.server = null
    this.actualPort = null
    if (!server) return

    await new Promise<void>((resolveClose, rejectClose) => {
      server.close((error) => {
        if (error) {
          rejectClose(error)
          return
        }
        resolveClose()
      })
    })
  }

  private getAiManagerManifest(): AiManagerManifest {
    return buildAiManagerManifest()
  }

  private async executeAiManagerDirective(
    body: Record<string, unknown>
  ): Promise<AiManagerDirectiveResult> {
    const directive = this.normalizeAiManagerDirective(body)
    if (directive.target.kind !== 'self-iteration-task') {
      throw new AppError(
        'VALIDATION',
        'The current AI manager control plane supports target.kind=self-iteration-task.'
      )
    }

    const taskId = requireStringValue(directive.target.taskId, 'target.taskId')
    const workspaceRoot = requireStringValue(directive.target.workspaceRoot, 'target.workspaceRoot')
    const directiveId = createAiManagerDirectiveId()
    const takeoverIntent = TakeoverIntents.includes(
      directive.intent as (typeof TakeoverIntents)[number]
    )
      ? (directive.intent as SelfIterationSupervisorTakeoverIntent)
      : 'inspect'
    const actor = directive.actor ?? DefaultAiManagerActor
    this.aiManagerDirectiveStore.recordStarted(workspaceRoot, directiveId, directive)

    try {
      const takeoverTurn = await this.service.takeoverTurn({
        ...directive,
        taskId,
        workspaceRoot,
        runId: toOptional(directive.target.runId),
        sessionId: toOptional(directive.target.sessionId),
        requestedBy: actor.id,
        intent: takeoverIntent,
      })
      const result = buildAiManagerDirectiveResult(directive, takeoverTurn, { directiveId })
      this.aiManagerDirectiveStore.recordCompleted(workspaceRoot, directiveId, directive, result)
      return result
    } catch (error) {
      this.aiManagerDirectiveStore.recordFailed(workspaceRoot, directiveId, directive, error)
      throw error
    }
  }

  private listAiManagerDirectives(url: URL): AiManagerDirectiveHistory {
    return this.aiManagerDirectiveStore.listHistory(requireQueryString(url, 'workspaceRoot'), {
      limit: optionalQueryInteger(url, 'limit', 1),
      taskId: optionalStringValue(url.searchParams.get('taskId'), 'taskId'),
      actorId: optionalStringValue(url.searchParams.get('actorId'), 'actorId'),
    })
  }

  private async executeAiManagerAction(
    body: Record<string, unknown>
  ): Promise<AiManagerActionResult> {
    const request = this.normalizeAiManagerAction(body)
    if (request.target.kind !== 'self-iteration-task') {
      throw new AppError(
        'VALIDATION',
        'The current AI manager action gateway supports target.kind=self-iteration-task.'
      )
    }

    const taskId = requireStringValue(request.target.taskId, 'target.taskId')
    const workspaceRoot = requireStringValue(request.target.workspaceRoot, 'target.workspaceRoot')
    const action = this.resolveAiManagerAction(request)
    const actionId = createAiManagerActionId()
    this.aiManagerActionStore.recordStarted(workspaceRoot, actionId, request, action)

    try {
      const output = await this.executeSelfIterationAiManagerAction(
        workspaceRoot,
        taskId,
        action,
        request
      )
      const result = buildAiManagerActionResult(request, {
        actionId,
        action,
        outputKind: output.kind,
        output: output.value,
        nextActions: output.nextActions,
      })
      this.aiManagerActionStore.recordCompleted(workspaceRoot, actionId, request, result)
      return result
    } catch (error) {
      this.aiManagerActionStore.recordFailed(workspaceRoot, actionId, request, action, error)
      throw error
    }
  }

  private listAiManagerActions(url: URL): AiManagerActionHistory {
    return this.aiManagerActionStore.listHistory(requireQueryString(url, 'workspaceRoot'), {
      limit: optionalQueryInteger(url, 'limit', 1),
      taskId: optionalStringValue(url.searchParams.get('taskId'), 'taskId'),
      actorId: optionalStringValue(url.searchParams.get('actorId'), 'actorId'),
      directiveId: optionalStringValue(url.searchParams.get('directiveId'), 'directiveId'),
    })
  }

  private normalizeAiManagerAction(body: Record<string, unknown>): AiManagerActionRequest {
    const target = optionalPlainObjectValue(body.target, 'target') ?? {}
    const actor = this.normalizeAiManagerActor(optionalPlainObjectValue(body.actor, 'actor'))
    const params = optionalPlainObjectValue(body.params, 'params') ?? {}
    const targetKind = optionalStringValue(target.kind, 'target.kind') ?? 'self-iteration-task'

    return {
      target: {
        kind: targetKind as AiManagerActionRequest['target']['kind'],
        workspaceRoot: toOptional(
          optionalStringValue(target.workspaceRoot, 'target.workspaceRoot') ??
            optionalStringValue(body.workspaceRoot, 'workspaceRoot')
        ),
        taskId: toOptional(
          optionalStringValue(target.taskId, 'target.taskId') ??
            optionalStringValue(body.taskId, 'taskId')
        ),
        runId: toOptional(
          optionalStringValue(target.runId, 'target.runId') ??
            optionalStringValue(body.runId, 'runId')
        ),
        sessionId: toOptional(
          optionalStringValue(target.sessionId, 'target.sessionId') ??
            optionalStringValue(body.sessionId, 'sessionId')
        ),
      },
      actor,
      action: toOptional(
        optionalStringValue(body.action, 'action') as Nullable<SelfIterationSupervisorControlAction>
      ),
      capabilityId: toOptional(optionalStringValue(body.capabilityId, 'capabilityId')),
      directiveId: toOptional(optionalStringValue(body.directiveId, 'directiveId')),
      params,
      executionProfile: toOptional(
        optionalTypedPlainObjectValue<AiManagerActionRequest['executionProfile']>(
          body.executionProfile,
          'executionProfile'
        )
      ),
      pluginProfile: optionalPlainObjectValue(
        body.pluginProfile,
        'pluginProfile'
      ) as AiManagerActionRequest['pluginProfile'],
      permissionProfile: toOptional(
        optionalTypedPlainObjectValue<AiManagerActionRequest['permissionProfile']>(
          body.permissionProfile,
          'permissionProfile'
        )
      ),
      supervisorProfile: toOptional(
        optionalTypedPlainObjectValue<AiManagerActionRequest['supervisorProfile']>(
          body.supervisorProfile,
          'supervisorProfile'
        )
      ),
      metadata: toOptional(optionalPlainObjectValue(body.metadata, 'metadata')),
    }
  }

  private resolveAiManagerAction(
    request: AiManagerActionRequest
  ): SelfIterationSupervisorControlAction {
    const action =
      request.action ?? toNullable(request.capabilityId?.replace(/^self-iteration\./, ''))
    if (!action || !(AiManagerSelfIterationActions as readonly string[]).includes(action)) {
      throw new AppError(
        'VALIDATION',
        `action must be one of ${AiManagerSelfIterationActions.join(', ')}.`
      )
    }
    return action as SelfIterationSupervisorControlAction
  }

  private buildAiManagerActionBody(request: AiManagerActionRequest): Record<string, unknown> {
    const actor = request.actor ?? DefaultAiManagerActor
    return {
      ...(request.params ?? {}),
      workspaceRoot: request.target.workspaceRoot,
      taskId: request.target.taskId,
      runId: toOptional(request.target.runId),
      sessionId: toOptional(request.target.sessionId),
      requestedBy: actor.id,
      executionProfile: toOptional(request.executionProfile),
      pluginProfile: toOptional(request.pluginProfile),
      permissionProfile: toOptional(request.permissionProfile),
    }
  }

  private async executeSelfIterationAiManagerAction(
    workspaceRoot: string,
    taskId: string,
    action: SelfIterationSupervisorControlAction,
    request: AiManagerActionRequest
  ): Promise<{ kind: string; value: unknown; nextActions: string[] }> {
    const url = new URL(
      `/ai-manager/actions?workspaceRoot=${encodeURIComponent(workspaceRoot)}`,
      `http://${this.options.host}`
    )
    const body = this.buildAiManagerActionBody(request)

    switch (action) {
      case 'abort-run': {
        const abort = this.service.abortRun(normalizeAbortRunRequest(body))
        return { kind: abort.kind, value: abort, nextActions: abort.nextActions }
      }
      case 'append-message': {
        const control = this.appendSupervisorMessage(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'inspect-runtime-context': {
        const runtimeContext = await this.inspectRuntimeContext(url, taskId, body)
        return {
          kind: runtimeContext.kind,
          value: runtimeContext,
          nextActions: runtimeContext.nextActions,
        }
      }
      case 'probe-tool': {
        const probe = await this.probeTool(url, taskId, body)
        return { kind: probe.kind, value: probe, nextActions: probe.nextActions }
      }
      case 'provide-approval': {
        const control = this.appendSupervisorApproval(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'record-supervisor-turn': {
        const control = this.appendSupervisorTurn(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'record-supervisor-evaluation': {
        const control = this.appendSupervisorEvaluation(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'run-quality': {
        const control = this.appendSupervisorQualityRun(url, taskId, body)
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'set-execution-profile': {
        const control = this.appendSupervisorProfileControl(
          url,
          taskId,
          SupervisorProfileControlRoutes[0],
          body
        )
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'set-permission-profile': {
        const control = this.appendSupervisorProfileControl(
          url,
          taskId,
          SupervisorProfileControlRoutes[1],
          body
        )
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'set-plugin-profile': {
        const control = this.appendSupervisorProfileControl(
          url,
          taskId,
          SupervisorProfileControlRoutes[2],
          body
        )
        return { kind: control.kind, value: control, nextActions: control.nextActions }
      }
      case 'takeover-turn': {
        const takeoverTurn = await this.takeoverTurn(url, taskId, body)
        return {
          kind: takeoverTurn.kind,
          value: takeoverTurn,
          nextActions: takeoverTurn.nextActions,
        }
      }
    }
  }

  private normalizeAiManagerDirective(body: Record<string, unknown>): AiManagerDirectiveRequest {
    const target = optionalPlainObjectValue(body.target, 'target') ?? {}
    const actor = this.normalizeAiManagerActor(optionalPlainObjectValue(body.actor, 'actor'))
    const intent = optionalStringValue(body.intent, 'intent')
    const targetKind = optionalStringValue(target.kind, 'target.kind') ?? 'self-iteration-task'

    if (intent && !(AiManagerDirectiveIntents as readonly string[]).includes(intent)) {
      throw new AppError(
        'VALIDATION',
        `intent must be one of ${AiManagerDirectiveIntents.join(', ')}.`
      )
    }

    return {
      target: {
        kind: targetKind as AiManagerDirectiveRequest['target']['kind'],
        workspaceRoot: toOptional(
          optionalStringValue(target.workspaceRoot, 'target.workspaceRoot') ??
            optionalStringValue(body.workspaceRoot, 'workspaceRoot')
        ),
        taskId: toOptional(
          optionalStringValue(target.taskId, 'target.taskId') ??
            optionalStringValue(body.taskId, 'taskId')
        ),
        runId: toOptional(
          optionalStringValue(target.runId, 'target.runId') ??
            optionalStringValue(body.runId, 'runId')
        ),
        sessionId: toOptional(
          optionalStringValue(target.sessionId, 'target.sessionId') ??
            optionalStringValue(body.sessionId, 'sessionId')
        ),
      },
      actor,
      instruction: requireStringValue(body.instruction ?? body.message, 'instruction'),
      intent: intent as AiManagerDirectiveRequest['intent'],
      observations: optionalStringArrayValue(body.observations, 'observations'),
      completedActions: optionalStringArrayValue(body.completedActions, 'completedActions'),
      executionProfile: toOptional(
        optionalTypedPlainObjectValue<AiManagerDirectiveRequest['executionProfile']>(
          body.executionProfile,
          'executionProfile'
        )
      ),
      pluginProfile: optionalPlainObjectValue(
        body.pluginProfile,
        'pluginProfile'
      ) as AiManagerDirectiveRequest['pluginProfile'],
      permissionProfile: toOptional(
        optionalTypedPlainObjectValue<AiManagerDirectiveRequest['permissionProfile']>(
          body.permissionProfile,
          'permissionProfile'
        )
      ),
      supervisorProfile: toOptional(
        optionalTypedPlainObjectValue<AiManagerDirectiveRequest['supervisorProfile']>(
          body.supervisorProfile,
          'supervisorProfile'
        )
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
      metadata: toOptional(optionalPlainObjectValue(body.metadata, 'metadata')),
    }
  }

  private normalizeAiManagerActor(actor: Nullable<Record<string, unknown>>): AiManagerActor {
    if (!actor) {
      return DefaultAiManagerActor
    }

    const kind = optionalStringValue(actor.kind, 'actor.kind') ?? DefaultAiManagerActor.kind
    if (!(AiManagerActorKinds as readonly string[]).includes(kind)) {
      throw new AppError(
        'VALIDATION',
        `actor.kind must be one of ${AiManagerActorKinds.join(', ')}.`
      )
    }

    return {
      id: optionalStringValue(actor.id, 'actor.id') ?? DefaultAiManagerActor.id,
      kind: kind as AiManagerActor['kind'],
      label: toOptional(optionalStringValue(actor.label, 'actor.label')),
    }
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', `http://${this.options.host}`)

    if (url.pathname === '/health') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      jsonResponse(response, 200, {
        ok: true,
        kind: 'velaros.selfIterationAppTaskGateway',
        schemaVersion: 1,
        state: this.state,
        routes: [
          { method: 'GET', path: '/health' },
          { method: 'GET', path: '/ai-manager/manifest' },
          { method: 'GET', path: '/ai-manager/actions' },
          { method: 'POST', path: '/ai-manager/actions' },
          { method: 'GET', path: '/ai-manager/directives' },
          { method: 'POST', path: '/ai-manager/directives' },
          { method: 'GET', path: '/tasks/latest' },
          { method: 'GET', path: '/tasks/:taskId' },
          { method: 'POST', path: '/tasks/plan' },
          { method: 'POST', path: '/tasks/prepare' },
          { method: 'POST', path: '/tasks/execute' },
          { method: 'POST', path: '/tasks/:taskId/append-message' },
          { method: 'POST', path: '/tasks/:taskId/tool-probe' },
          { method: 'POST', path: '/tasks/:taskId/runtime-context' },
          { method: 'POST', path: '/tasks/:taskId/takeover-turn' },
          { method: 'POST', path: '/tasks/:taskId/approval' },
          { method: 'GET', path: '/tasks/:taskId/supervisor-events' },
          { method: 'POST', path: '/tasks/:taskId/supervisor-turn' },
          { method: 'POST', path: '/tasks/:taskId/supervisor-evaluation' },
          { method: 'POST', path: '/tasks/:taskId/quality' },
          { method: 'POST', path: '/tasks/:taskId/execution-profile' },
          { method: 'POST', path: '/tasks/:taskId/permission-profile' },
          { method: 'POST', path: '/tasks/:taskId/plugin-profile' },
          { method: 'POST', path: '/runs/events' },
          { method: 'POST', path: '/runs/abort' },
        ],
        notes: [
          'This gateway runs inside the VelarOS main process and can execute the internal AI runner.',
          'Bind only to localhost unless an authenticated local proxy is placed in front of it.',
        ],
      })
      return
    }

    if (url.pathname === '/ai-manager/manifest') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      jsonResponse(response, 200, {
        ok: true,
        manifest: this.getAiManagerManifest(),
      })
      return
    }

    if (url.pathname === '/ai-manager/actions') {
      if (request.method === 'GET') {
        jsonResponse(response, 200, {
          ok: true,
          history: this.listAiManagerActions(url),
        })
        return
      }
      if (request.method !== 'POST') return methodNotAllowed(response, ['GET', 'POST'])
      const body = await readJsonBody(request)
      const action = await this.executeAiManagerAction(body)
      jsonResponse(response, 200, {
        ok: true,
        action,
      })
      return
    }

    if (url.pathname === '/ai-manager/directives') {
      if (request.method === 'GET') {
        jsonResponse(response, 200, {
          ok: true,
          history: this.listAiManagerDirectives(url),
        })
        return
      }
      if (request.method !== 'POST') return methodNotAllowed(response, ['GET', 'POST'])
      const body = await readJsonBody(request)
      const directive = await this.executeAiManagerDirective(body)
      jsonResponse(response, 200, {
        ok: true,
        directive,
      })
      return
    }

    if (url.pathname === '/tasks/latest') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const status = this.artifactStore.readLatestTaskStatus(
        requireQueryString(url, 'workspaceRoot')
      )
      jsonResponse(response, 200, {
        ok: true,
        status,
        result: status.result,
        evaluation: status.evaluation,
        artifacts: status.artifacts,
      })
      return
    }

    if (url.pathname === '/tasks/plan') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const prepared = normalizePreparationRequest(body)
      jsonResponse(response, 200, {
        ok: true,
        plan: this.service.buildTaskGatewayPlan(prepared.request),
      })
      return
    }

    if (url.pathname === '/tasks/prepare') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const prepared = withGatewayPreparationIdentity(normalizePreparationRequest(body))
      const preparation = this.service.prepareTaskRun(prepared.request, {
        taskId: prepared.taskId,
        sessionId: prepared.sessionId,
      })
      this.broadcastDevSessionUpsert({
        request: prepared.request,
        taskId: preparation.taskId,
        sessionId: preparation.run.sessionId,
        runId: preparation.run.id,
        isStreaming: false,
      })
      jsonResponse(response, 200, {
        ok: true,
        preparation,
      })
      return
    }

    if (url.pathname === '/tasks/execute') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const executionRequest = withGatewayTaskIdentity(normalizeExecutionRequest(body))
      this.broadcastDevSessionUpsert({
        request: executionRequest.request,
        taskId: executionRequest.taskId!,
        sessionId: executionRequest.sessionId!,
        runId: null,
        isStreaming: true,
      })
      const execution = await this.service.executeTaskRun(executionRequest)
      const persisted = this.artifactStore.writeAppExecutionResult(executionRequest, execution)
      jsonResponse(response, 200, {
        ok: true,
        execution,
        status: persisted.status,
        result: persisted.result,
        artifacts: persisted.status.artifacts,
        evaluation: execution.evaluation,
        runnerExecution: execution.runnerExecution,
        qualityEvidence: execution.qualityEvidence,
      })
      return
    }

    const appendMessageTaskId = matchTaskAppendMessage(url.pathname)
    if (appendMessageTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.appendSupervisorMessage(url, appendMessageTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const toolProbeTaskId = matchTaskToolProbe(url.pathname)
    if (toolProbeTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const probe = await this.probeTool(url, toolProbeTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        probe,
      })
      return
    }

    const runtimeContextTaskId = matchTaskRuntimeContext(url.pathname)
    if (runtimeContextTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const runtimeContext = await this.inspectRuntimeContext(url, runtimeContextTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        runtimeContext,
      })
      return
    }

    const takeoverTurnTaskId = matchTaskTakeoverTurn(url.pathname)
    if (takeoverTurnTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const takeoverTurn = await this.takeoverTurn(url, takeoverTurnTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        takeoverTurn,
      })
      return
    }

    const approvalTaskId = matchTaskApproval(url.pathname)
    if (approvalTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.appendSupervisorApproval(url, approvalTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const supervisorEventsTaskId = matchTaskSupervisorEvents(url.pathname)
    if (supervisorEventsTaskId) {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const stream = this.readSupervisorEventStream(url, supervisorEventsTaskId)
      jsonResponse(response, 200, {
        ok: true,
        stream,
        controls: stream.controls,
      })
      return
    }

    const supervisorTurnTaskId = matchTaskSupervisorTurn(url.pathname)
    if (supervisorTurnTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.appendSupervisorTurn(url, supervisorTurnTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const supervisorEvaluationTaskId = matchTaskSupervisorEvaluation(url.pathname)
    if (supervisorEvaluationTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.appendSupervisorEvaluation(url, supervisorEvaluationTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const qualityTaskId = matchTaskQuality(url.pathname)
    if (qualityTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.appendSupervisorQualityRun(url, qualityTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const profileControlMatch = matchTaskProfileControl(url.pathname)
    if (profileControlMatch) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.appendSupervisorProfileControl(
        url,
        profileControlMatch.taskId,
        profileControlMatch.route,
        body
      )
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const taskId = matchTaskId(url.pathname)
    if (taskId) {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const status = this.artifactStore.readTaskStatus(
        requireQueryString(url, 'workspaceRoot'),
        taskId
      )
      jsonResponse(response, 200, {
        ok: true,
        status,
        result: status.result,
        evaluation: status.evaluation,
        artifacts: status.artifacts,
      })
      return
    }

    if (url.pathname === '/runs/events') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const tail = this.service.getRunEventTail(normalizeRunEventTailRequest(body))
      jsonResponse(response, 200, {
        ok: true,
        tail,
      })
      return
    }

    if (url.pathname === '/runs/abort') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const abort = this.service.abortRun(normalizeAbortRunRequest(body))
      jsonResponse(response, 200, {
        ok: true,
        abort,
      })
      return
    }

    jsonResponse(response, 404, {
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `Unknown route: ${request.method ?? 'GET'} ${url.pathname}`,
      },
    })
  }

  private readSupervisorEventStream(url: URL, taskId: string): SelfIterationSupervisorEventStream {
    const workspaceRoot = requireQueryString(url, 'workspaceRoot')
    const status = this.readTaskStatusIfAvailable(workspaceRoot, taskId)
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

    return this.service.getSupervisorEventStream(requestEnvelope)
  }

  private async probeTool(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationToolProbeResult> {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const taskStatus = this.readTaskStatusIfAvailable(workspaceRoot, taskId)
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

    return this.service.probeTool(probeRequest)
  }

  private async inspectRuntimeContext(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationRuntimeContextProbeResult> {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const taskStatus = this.readTaskStatusIfAvailable(workspaceRoot, taskId)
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

    return this.service.inspectRuntimeContext(inspectRequest)
  }

  private async takeoverTurn(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): Promise<SelfIterationSupervisorTakeoverTurnResult> {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const taskStatus = this.readTaskStatusIfAvailable(workspaceRoot, taskId)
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
    const intent = optionalStringValue(
      body.intent,
      'intent'
    ) as Nullable<SelfIterationSupervisorTakeoverIntent>
    const takeoverRequest: SelfIterationSupervisorTakeoverTurnRequest = {
      taskId,
      workspaceRoot,
      runId: toOptional(runId),
      sessionId: toOptional(sessionId),
      requestedBy,
      instruction,
      intent: toOptional(
        optionalWhen(
          intent && (TakeoverIntents as readonly string[]).includes(intent),
          intent as SelfIterationSupervisorTakeoverIntent
        )
      ),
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

    return this.service.takeoverTurn(takeoverRequest)
  }

  private appendSupervisorTurn(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const observed = requireStringValue(body.observed, 'observed')
    const decision = requireStringValue(body.decision, 'decision')
    const actionSummary = optionalStringValue(body.actionSummary, 'actionSummary')
    const reasonSummary = optionalStringValue(body.reasonSummary, 'reasonSummary')
    const result = optionalStringValue(body.result, 'result')
    const nextWatch = optionalStringValue(body.nextWatch, 'nextWatch')
    const runId =
      optionalStringValue(body.runId, 'runId') ??
      this.artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

    if (!runId) {
      throw new AppError(
        'VALIDATION',
        'Task has no runId; cannot record a supervisor turn in the run ledger.'
      )
    }

    const turnRequest: SelfIterationSupervisorRecordTurnRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      observed,
      decision,
      actionSummary: toOptional(actionSummary),
      reasonSummary: toOptional(reasonSummary),
      result: toOptional(result),
      nextWatch: toOptional(nextWatch),
    }

    const event = this.service.appendEvent({
      runId,
      kind: 'note',
      title: 'Supervisor turn recorded',
      summary: messagePreview(decision),
      payload: {
        action: 'record-supervisor-turn',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        observed: turnRequest.observed,
        decision: turnRequest.decision,
        actionSummary: toNullable(turnRequest.actionSummary),
        reasonSummary: toNullable(turnRequest.reasonSummary),
        result: toNullable(turnRequest.result),
        nextWatch: toNullable(turnRequest.nextWatch),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'record-supervisor-turn',
      taskId,
      runId,
      status: 'recorded',
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use the Supervisor Lane or observe_task to review this external AI loop turn next to the internal AI run events.',
        'Keep one supervisor turn per observe-decision-act cycle so future external agents can replay the debugging chain.',
      ],
    }
  }

  private appendSupervisorEvaluation(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const evaluation = requirePlainObjectValue(body.evaluation, 'evaluation')
    const loop = optionalPlainObjectValue(body.loop, 'loop') ?? {}
    const summary =
      optionalStringValue(body.summary, 'summary') ??
      optionalStringValue(evaluation.summary, 'evaluation.summary') ??
      `Supervisor evaluation: ${optionalStringValue(evaluation.outcome, 'evaluation.outcome') ?? 'unknown'}`
    const runId =
      optionalStringValue(body.runId, 'runId') ??
      this.artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

    if (!runId) {
      throw new AppError(
        'VALIDATION',
        'Task has no runId; cannot record a supervisor evaluation in the run ledger.'
      )
    }

    const evaluationRequest: SelfIterationSupervisorRecordEvaluationRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      summary,
      evaluation,
      loop,
    }
    const event = this.service.appendEvent({
      runId,
      kind: 'note',
      title: 'Supervisor evaluation recorded',
      summary: messagePreview(summary),
      payload: {
        action: 'record-supervisor-evaluation',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        evaluation: evaluationRequest.evaluation,
        loop: evaluationRequest.loop ?? {},
        outcome: toNullable(evaluation.outcome),
        stopReason: toNullable(evaluation.stopReason),
        repairActions: toNullable(evaluation.repairActions),
        qualityRuns: toNullable(evaluation.qualityRuns),
        latestQualityStatus: toNullable(evaluation.latestQualityStatus),
        latestQualityRunId: toNullable(evaluation.latestQualityRunId),
        finalTaskId: toNullable(evaluation.finalTaskId),
        issues: toNullable(evaluation.issues),
        nextActions: toNullable(evaluation.nextActions),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'record-supervisor-evaluation',
      taskId,
      runId,
      status: 'recorded',
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use the Supervisor Lane or observe_task to review the external supervisor evaluation.',
        'Use the recorded outcome, stop reason, and issues to decide the next control action.',
      ],
    }
  }

  private readTaskStatusIfAvailable(
    workspaceRoot: string,
    taskId: string
  ): Nullable<SelfIterationTaskStatus> {
    try {
      return this.artifactStore.readTaskStatus(workspaceRoot, taskId)
    } catch (error) {
      if (notFoundAppError(error)) {
        return null
      }
      throw error
    }
  }

  private tryProvideRuntimeInput(
    taskStatus: Nullable<SelfIterationTaskStatus>,
    request: SelfIterationSupervisorAppendMessageRequest
  ): SelfIterationSupervisorRuntimeDelivery {
    if (request.target !== 'internal-ai-debug-session') {
      return {
        execution: null,
        skippedReason: 'Supervisor note target does not deliver into the internal AI runtime.',
      }
    }

    if (!taskStatus) {
      return {
        execution: null,
        skippedReason:
          'Task status artifact is not available, so the internal session cannot be resolved.',
      }
    }

    try {
      return {
        execution: this.service.provideExecutionInput({
          sessionId: taskStatus.runner.sessionId,
          answer: request.message,
        }),
        skippedReason: null,
      }
    } catch (error) {
      const appError = notFoundAppError(error)
      if (appError) {
        return {
          execution: null,
          skippedReason: appError.message,
        }
      }
      throw error
    }
  }

  private tryResolveRuntimeConfirmation(
    taskStatus: Nullable<SelfIterationTaskStatus>,
    request: SelfIterationSupervisorProvideApprovalRequest
  ): SelfIterationSupervisorRuntimeDelivery {
    if (!taskStatus) {
      return {
        execution: null,
        skippedReason:
          'Task status artifact is not available, so the internal session cannot be resolved.',
      }
    }

    try {
      const confirmationRequest: ExecutionResolveConfirmationRequest = {
        sessionId: taskStatus.runner.sessionId,
        approved: request.decision === 'approved',
      }
      if (request.reason) {
        confirmationRequest.rejectionMessage = request.reason
      }

      return {
        execution: this.service.resolveExecutionConfirmation(confirmationRequest),
        skippedReason: null,
      }
    } catch (error) {
      const appError = notFoundAppError(error)
      if (appError) {
        return {
          execution: null,
          skippedReason: appError.message,
        }
      }
      throw error
    }
  }

  private appendSupervisorMessage(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const message = requireStringValue(body.message, 'message')
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const target = optionalStringValue(body.target, 'target') ?? 'internal-ai-debug-session'
    const explicitRunId = optionalStringValue(body.runId, 'runId')
    const taskStatus = explicitRunId
      ? this.readTaskStatusIfAvailable(workspaceRoot, taskId)
      : this.artifactStore.readTaskStatus(workspaceRoot, taskId)
    const runId = explicitRunId ?? taskStatus?.runner.runId

    if (!runId) {
      throw new AppError(
        'VALIDATION',
        'Task has no runId; cannot append a supervisor message to the run ledger.'
      )
    }

    const appendRequest: SelfIterationSupervisorAppendMessageRequest = {
      taskId,
      workspaceRoot,
      runId,
      message,
      requestedBy,
      target: target === 'supervisor-note' ? 'supervisor-note' : 'internal-ai-debug-session',
    }
    const runtimeDelivery = this.tryProvideRuntimeInput(taskStatus, appendRequest)
    const delivery: SelfIterationSupervisorControlResult['delivery'] = runtimeDelivery.execution
      ? 'runtime-applied'
      : 'ledger-only'
    const event = this.service.appendEvent({
      runId,
      kind: 'user-command',
      title: runtimeDelivery.execution
        ? 'Supervisor message delivered to runtime'
        : 'Supervisor message appended',
      summary: messagePreview(message),
      payload: {
        action: 'append-message',
        taskId,
        workspaceRoot,
        requestedBy,
        target: appendRequest.target,
        delivery,
        message,
        runtimeExecution: runtimeDelivery.execution
          ? summarizeRuntimeExecution(runtimeDelivery.execution)
          : null,
        runtimeDeliverySkippedReason: toNullable(runtimeDelivery.skippedReason),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'append-message',
      taskId,
      runId,
      status: 'recorded',
      delivery,
      event,
      nextActions: runtimeDelivery.execution
        ? [
            'Use observe_task or POST /runs/events to confirm the runtime-applied supervisor message is visible in the run ledger.',
            'Continue observing the internal AI execution; it should resume from the external supervisor input.',
          ]
        : [
            'Use observe_task or POST /runs/events to confirm the message is visible in the run ledger.',
            'No internal execution was waiting for input, so this message remains an auditable supervisor event for the next repair or control turn.',
          ],
    }
  }

  private appendSupervisorProfileControl(
    url: URL,
    taskId: string,
    route: SelfIterationSupervisorProfileControlRoute,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const profile = requirePlainObjectValue(body.profile, 'profile')
    const runId =
      optionalStringValue(body.runId, 'runId') ??
      this.artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

    if (!runId) {
      throw new AppError(
        'VALIDATION',
        'Task has no runId; cannot record supervisor profile control in the run ledger.'
      )
    }

    const controlRequest: SelfIterationSupervisorProfileControlRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      profile,
    }
    const runtimeDeliverySkippedReason = profileControlRuntimeSkippedReason(route)
    const event = this.service.appendEvent({
      runId,
      kind: 'user-command',
      title: route.title,
      summary: route.summary,
      payload: {
        action: route.action,
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        profile: controlRequest.profile,
        profileKind: route.profileKind,
        hotUpdateSupported: false,
        appliesTo: 'next-repair-task',
        effectiveScope: 'next-dispatched-internal-run',
        runtimeDeliverySkippedReason,
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: route.action,
      taskId,
      runId,
      status: 'recorded',
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use observe_task or POST /runs/events to confirm the profile control is visible in the run ledger.',
        'The next repair or dispatched internal AI runner will consume this profile event; active executions are not hot-swapped.',
        runtimeDeliverySkippedReason,
      ],
    }
  }

  private appendSupervisorQualityRun(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const qualityRunId = requireStringValue(body.qualityRunId, 'qualityRunId')
    const status = requireStringEnumValue<SelfIterationSupervisorQualityStatus>(
      body.status,
      'status',
      ['passed', 'failed', 'skipped', 'unknown']
    )
    const qualityPolicy = optionalStringValue(body.qualityPolicy, 'qualityPolicy')
    const policy = qualityPolicy
      ? requireStringEnumValue<SelfIterationTaskQualityPolicy>(qualityPolicy, 'qualityPolicy', [
          'changed',
          'focused',
          'full',
        ])
      : null
    const command = optionalStringValue(body.command, 'command')
    const suiteIds = optionalStringArrayValue(body.suiteIds, 'suiteIds')
    const artifacts = optionalPlainObjectValue(body.artifacts, 'artifacts') ?? {}
    const result = optionalPlainObjectValue(body.result, 'result') ?? {}
    const runId =
      optionalStringValue(body.runId, 'runId') ??
      this.artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

    if (!runId) {
      throw new AppError(
        'VALIDATION',
        'Task has no runId; cannot record supervisor quality run in the run ledger.'
      )
    }

    const qualityRequest: SelfIterationSupervisorRunQualityRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      qualityRunId,
      status,
      suiteIds,
      artifacts,
      result,
      qualityPolicy: toOptional(policy),
      command: toOptional(command),
    }

    const event = this.service.appendEvent({
      runId,
      kind: 'verification',
      title: 'Supervisor quality run recorded',
      summary: `${qualityRunId}: ${status}`,
      payload: {
        action: 'run-quality',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'external-executed',
        qualityRunId: qualityRequest.qualityRunId,
        status: qualityRequest.status,
        suiteIds: qualityRequest.suiteIds ?? [],
        qualityPolicy: toNullable(qualityRequest.qualityPolicy),
        command: toNullable(qualityRequest.command),
        artifacts: qualityRequest.artifacts ?? {},
        result: qualityRequest.result ?? {},
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'run-quality',
      taskId,
      runId,
      status: 'recorded',
      delivery: 'external-executed',
      event,
      nextActions: [
        'Use observe_task to confirm the external quality run is visible in the internal run ledger.',
        'Use the recorded quality artifacts to decide whether to repair code, prompts, tools, permissions, or docs.',
      ],
    }
  }

  private appendSupervisorApproval(
    url: URL,
    taskId: string,
    body: Record<string, unknown>
  ): SelfIterationSupervisorControlResult {
    const workspaceRoot =
      optionalStringValue(body.workspaceRoot, 'workspaceRoot') ??
      requireQueryString(url, 'workspaceRoot')
    const requestedBy = optionalStringValue(body.requestedBy, 'requestedBy') ?? 'external-ai'
    const decision = requireStringEnumValue<SelfIterationSupervisorApprovalDecision>(
      body.decision,
      'decision',
      ['approved', 'denied']
    )
    const riskLevel = requireStringEnumValue<SelfIterationSupervisorApprovalRiskLevel>(
      body.riskLevel,
      'riskLevel',
      ['low', 'high']
    )
    const reason = optionalStringValue(body.reason, 'reason')
    const approvalId = optionalStringValue(body.approvalId, 'approvalId')
    const target = optionalStringValue(body.target, 'target')
    const explicitRunId = optionalStringValue(body.runId, 'runId')
    const taskStatus = explicitRunId
      ? this.readTaskStatusIfAvailable(workspaceRoot, taskId)
      : this.artifactStore.readTaskStatus(workspaceRoot, taskId)
    const runId = explicitRunId ?? taskStatus?.runner.runId

    if (!runId) {
      throw new AppError(
        'VALIDATION',
        'Task has no runId; cannot record supervisor approval in the run ledger.'
      )
    }

    const approvalRequest: SelfIterationSupervisorProvideApprovalRequest = {
      taskId,
      workspaceRoot,
      runId,
      requestedBy,
      decision,
      riskLevel,
      approvalId: toOptional(approvalId),
      target: toOptional(target),
      reason: toOptional(reason),
    }

    const runtimeDelivery = this.tryResolveRuntimeConfirmation(taskStatus, approvalRequest)
    const delivery: SelfIterationSupervisorControlResult['delivery'] = runtimeDelivery.execution
      ? 'runtime-applied'
      : 'ledger-only'
    const event = this.service.appendEvent({
      runId,
      kind: 'user-command',
      title: runtimeDelivery.execution
        ? decision === 'approved'
          ? 'Supervisor approval applied to runtime'
          : 'Supervisor denial applied to runtime'
        : decision === 'approved'
          ? 'Supervisor approval granted'
          : 'Supervisor approval denied',
      summary: reason ?? `${decision} ${riskLevel} risk request`,
      payload: {
        action: 'provide-approval',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery,
        decision: approvalRequest.decision,
        riskLevel: approvalRequest.riskLevel,
        approvalId: toNullable(approvalRequest.approvalId),
        target: toNullable(approvalRequest.target),
        reason: toNullable(approvalRequest.reason),
        runtimeExecution: runtimeDelivery.execution
          ? summarizeRuntimeExecution(runtimeDelivery.execution)
          : null,
        runtimeDeliverySkippedReason: toNullable(runtimeDelivery.skippedReason),
      },
    })

    return {
      schemaVersion: 1,
      kind: 'velaros.selfIterationSupervisorControlResult',
      generatedAt: new Date().toISOString(),
      action: 'provide-approval',
      taskId,
      runId,
      status: 'recorded',
      delivery,
      event,
      nextActions: runtimeDelivery.execution
        ? [
            'Use observe_task or POST /runs/events to confirm the runtime-applied approval is visible in the run ledger.',
            'Continue observing the internal AI execution; it should resume from the external supervisor decision.',
          ]
        : [
            'Use observe_task or POST /runs/events to confirm the approval control is visible in the run ledger.',
            'No internal execution was waiting for confirmation, so this approval remains an auditable supervisor event for the next repair or control turn.',
          ],
    }
  }
}

export {
  createSelfIterationAppTaskServerOptionsFromEnv,
  DefaultSelfIterationAppGatewayHost,
  DefaultSelfIterationAppGatewayPort,
  SelfIterationAppTaskServer,
}
export type {
  SelfIterationAppTaskServerOptions,
  SelfIterationAppTaskServerServicePort,
  SelfIterationAppTaskServerState,
}
