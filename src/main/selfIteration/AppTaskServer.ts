import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'
import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationSupervisorAppendMessageRequest,
  SelfIterationSupervisorApprovalDecision,
  SelfIterationSupervisorApprovalRiskLevel,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorControlResult,
  SelfIterationSupervisorProvideApprovalRequest,
  SelfIterationSupervisorQualityStatus,
  SelfIterationSupervisorRecordTurnRequest,
  SelfIterationSupervisorRunQualityRequest,
  SelfIterationSupervisorSetExecutionProfileRequest,
  SelfIterationSupervisorSetPermissionProfileRequest,
  SelfIterationSupervisorSetPluginProfileRequest,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskQualityPolicy,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationTaskRunPreparationRequest,
} from '@shared/types'

import { env } from '../env/schema'

import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'

const DefaultSelfIterationAppGatewayHost = '127.0.0.1'
const DefaultSelfIterationAppGatewayPort = 8788
const MaxJsonBodyBytes = 1024 * 1024
const MessagePreviewMaxLength = 240
const log = logRuntime.tag('SelfIterationAppTaskServer')

type SelfIterationSupervisorProfileControlAction = Exclude<
  SelfIterationSupervisorControlAction,
  'abort-run' | 'append-message' | 'provide-approval' | 'record-supervisor-turn' | 'run-quality'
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
}

const SupervisorProfileControlRoutes: SelfIterationSupervisorProfileControlRoute[] = [
  {
    action: 'set-execution-profile',
    pathSegment: 'execution-profile',
    title: 'Supervisor execution profile updated',
    summary: 'Execution profile recorded for the supervised task.',
  },
  {
    action: 'set-permission-profile',
    pathSegment: 'permission-profile',
    title: 'Supervisor permission profile updated',
    summary: 'Permission profile recorded for the supervised task.',
  },
  {
    action: 'set-plugin-profile',
    pathSegment: 'plugin-profile',
    title: 'Supervisor plugin profile updated',
    summary: 'Plugin profile recorded for the supervised task.',
  },
]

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
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
  getRunEventTail(request: SelfIterationRunEventTailRequest): SelfIterationRunEventTail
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
  const enabled =
    !explicitDisabled &&
    (explicitEnabled ||
      (env.NODE_ENV === 'development' &&
        !env.VELAROS_SELF_ITERATION_TARGET &&
        !env.VELAROS_RUNTIME_TARGET))

  return {
    enabled,
    host:
      env.VELAROS_SELF_ITERATION_APP_GATEWAY_HOST.trim() ||
      DefaultSelfIterationAppGatewayHost,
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

function messagePreview(message: string): string {
  return message.length > MessagePreviewMaxLength
    ? `${message.slice(0, MessagePreviewMaxLength)}...[truncated]`
    : message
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

function matchTaskProfileControl(
  pathname: string
): Nullable<{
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

function normalizeExecutionRequest(body: Record<string, unknown>): SelfIterationTaskExecutionRequest {
  const maybeRequest = body.request
  if (isPlainObject(maybeRequest)) {
    return body as unknown as SelfIterationTaskExecutionRequest
  }

  return {
    request: body as unknown as SelfIterationTaskRequest,
  }
}

function normalizePreparationRequest(
  body: Record<string, unknown>
): SelfIterationTaskRunPreparationRequest {
  const maybeRequest = body.request
  if (isPlainObject(maybeRequest)) {
    return body as unknown as SelfIterationTaskRunPreparationRequest
  }

  return {
    request: body as unknown as SelfIterationTaskRequest,
  }
}

class SelfIterationAppTaskServer {
  private server: Nullable<Server> = null
  private actualPort: Nullable<number> = null

  constructor(
    private readonly service: SelfIterationAppTaskServerServicePort,
    private readonly options: SelfIterationAppTaskServerOptions =
      createSelfIterationAppTaskServerOptionsFromEnv(),
    private readonly artifactStore = new SelfIterationTaskArtifactStore()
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
          { method: 'GET', path: '/tasks/latest' },
          { method: 'GET', path: '/tasks/:taskId' },
          { method: 'POST', path: '/tasks/plan' },
          { method: 'POST', path: '/tasks/prepare' },
          { method: 'POST', path: '/tasks/execute' },
          { method: 'POST', path: '/tasks/:taskId/append-message' },
          { method: 'POST', path: '/tasks/:taskId/approval' },
          { method: 'POST', path: '/tasks/:taskId/supervisor-turn' },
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

    if (url.pathname === '/tasks/latest') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const status = this.artifactStore.readLatestTaskStatus(requireQueryString(url, 'workspaceRoot'))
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
      const prepared = normalizePreparationRequest(body)
      jsonResponse(response, 200, {
        ok: true,
        preparation: this.service.prepareTaskRun(prepared.request, {
          taskId: prepared.taskId,
          sessionId: prepared.sessionId,
        }),
      })
      return
    }

    if (url.pathname === '/tasks/execute') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const executionRequest = normalizeExecutionRequest(body)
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
      const tail = this.service.getRunEventTail(body as unknown as SelfIterationRunEventTailRequest)
      jsonResponse(response, 200, {
        ok: true,
        tail,
      })
      return
    }

    if (url.pathname === '/runs/abort') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const abort = this.service.abortRun(body as unknown as SelfIterationAbortRunRequest)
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
      ...(actionSummary ? { actionSummary } : {}),
      ...(reasonSummary ? { reasonSummary } : {}),
      ...(result ? { result } : {}),
      ...(nextWatch ? { nextWatch } : {}),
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
    const target =
      optionalStringValue(body.target, 'target') ?? 'internal-ai-debug-session'
    const runId =
      optionalStringValue(body.runId, 'runId') ??
      this.artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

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
    const event = this.service.appendEvent({
      runId,
      kind: 'user-command',
      title: 'Supervisor message appended',
      summary: messagePreview(message),
      payload: {
        action: 'append-message',
        taskId,
        workspaceRoot,
        requestedBy,
        target: appendRequest.target,
        delivery: 'ledger-only',
        message,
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
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use observe_task or POST /runs/events to confirm the message is visible in the run ledger.',
        'Live injection into an already-running internal AI execution is not wired yet; this message is an auditable supervisor event for the next control turn.',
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
        'Live mutation of an already-running internal AI execution is not wired yet; the next dispatched control turn should consume this profile event.',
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
      ? requireStringEnumValue<SelfIterationTaskQualityPolicy>(
          qualityPolicy,
          'qualityPolicy',
          ['changed', 'focused', 'full']
        )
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
      ...(policy ? { qualityPolicy: policy } : {}),
      ...(command ? { command } : {}),
      artifacts,
      result,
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
    const runId =
      optionalStringValue(body.runId, 'runId') ??
      this.artifactStore.readTaskStatus(workspaceRoot, taskId).runner.runId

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
      ...(approvalId ? { approvalId } : {}),
      ...(target ? { target } : {}),
      ...(reason ? { reason } : {}),
    }
    const event = this.service.appendEvent({
      runId,
      kind: 'user-command',
      title: decision === 'approved' ? 'Supervisor approval granted' : 'Supervisor approval denied',
      summary: reason ?? `${decision} ${riskLevel} risk request`,
      payload: {
        action: 'provide-approval',
        taskId,
        workspaceRoot,
        requestedBy,
        delivery: 'ledger-only',
        decision: approvalRequest.decision,
        riskLevel: approvalRequest.riskLevel,
        approvalId: toNullable(approvalRequest.approvalId),
        target: toNullable(approvalRequest.target),
        reason: toNullable(approvalRequest.reason),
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
      delivery: 'ledger-only',
      event,
      nextActions: [
        'Use observe_task or POST /runs/events to confirm the approval control is visible in the run ledger.',
        'Live permission release for an already-running internal AI execution is not wired yet; this approval is an auditable supervisor event for the next control turn.',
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
