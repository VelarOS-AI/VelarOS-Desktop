import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'

import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'
import type {
  SelfIterationAbortRunRequest,
  SelfIterationAbortRunResult,
  SelfIterationRunEventTail,
  SelfIterationRunEventTailRequest,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationTaskRunPreparationRequest,
} from '@shared/types'

import { env } from '../env/schema'

import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'

const DefaultSelfIterationAppGatewayHost = '127.0.0.1'
const DefaultSelfIterationAppGatewayPort = 8788
const MaxJsonBodyBytes = 1024 * 1024
const log = logRuntime.tag('SelfIterationAppTaskServer')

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
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          rejectBody(new AppError('VALIDATION', 'JSON request body must be an object.'))
          return
        }
        resolveBody(value as Record<string, unknown>)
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

function matchTaskId(pathname: string): Nullable<string> {
  const match = /^\/tasks\/([^/]+)$/.exec(pathname)
  if (!match) return null

  try {
    return decodeURIComponent(match[1])
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function normalizeExecutionRequest(body: Record<string, unknown>): SelfIterationTaskExecutionRequest {
  const maybeRequest = body.request
  if (maybeRequest && typeof maybeRequest === 'object' && !Array.isArray(maybeRequest)) {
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
  if (maybeRequest && typeof maybeRequest === 'object' && !Array.isArray(maybeRequest)) {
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
        this.actualPort = typeof address === 'object' && address ? address.port : this.options.port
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
