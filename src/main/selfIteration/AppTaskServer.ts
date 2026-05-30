import { createServer, type Server } from 'node:http'

import { BrowserWindow } from 'electron'

import { IpcChannel, type IpcEventChannel, type IpcEventPayload } from '@velaros/ipc'

import { AppError } from '@shared/error'
import type {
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
  SelfIterationSupervisorEventStream,
  SelfIterationSupervisorEventStreamRequest,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  SelfIterationSupervisorTakeoverTurnRequest,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationTaskExecutionRequest,
  SelfIterationTaskExecutionResult,
  SelfIterationTaskGatewayPlan,
  SelfIterationTaskRequest,
  SelfIterationTaskRunPreparation,
  SelfIterationToolProbeResult,
} from '@shared/types'

import { env } from '../env/schema'
import { typedIpc } from '../ipc/TypedIpc'
import { AiManagerActionStore } from '../storage/aiManager/ActionStore'
import { AiManagerDirectiveStore } from '../storage/aiManager/DirectiveStore'

import { AppTaskServerAiManagerControlPlane } from './AppTaskServerAiManagerControlPlane'
import { AppTaskServerHttpRouter } from './AppTaskServerHttpRouter'
import { jsonResponse, statusCodeForError } from './AppTaskServerRequest'
import { AppTaskServerRuntimeDelivery } from './AppTaskServerRuntimeDelivery'
import { AppTaskServerSupervisorControls } from './AppTaskServerSupervisorControls'
import { AppTaskServerSupervisorRuntimeGateway } from './AppTaskServerSupervisorRuntimeGateway'
import { AppTaskServerTaskLifecycle } from './AppTaskServerTaskLifecycle'
import { buildGatewayDevSessionTitle } from './AppTaskServerTaskRequest'
import { SelfIterationTaskArtifactStore } from './TaskArtifactStore'

const DefaultSelfIterationAppGatewayHost = '127.0.0.1'
const DefaultSelfIterationAppGatewayPort = 8788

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

class SelfIterationAppTaskServer {
  private server: Nullable<Server> = null
  private actualPort: Nullable<number> = null
  private readonly aiManagerControlPlane: AppTaskServerAiManagerControlPlane
  private readonly router: AppTaskServerHttpRouter
  private readonly runtimeDelivery: AppTaskServerRuntimeDelivery
  private readonly supervisorControls: AppTaskServerSupervisorControls
  private readonly supervisorRuntime: AppTaskServerSupervisorRuntimeGateway
  private readonly taskLifecycle: AppTaskServerTaskLifecycle

  constructor(
    private readonly service: SelfIterationAppTaskServerServicePort,
    private readonly options: SelfIterationAppTaskServerOptions = createSelfIterationAppTaskServerOptionsFromEnv(),
    private readonly artifactStore = new SelfIterationTaskArtifactStore(),
    private readonly aiManagerDirectiveStore = new AiManagerDirectiveStore(),
    private readonly aiManagerActionStore = new AiManagerActionStore()
  ) {
    this.runtimeDelivery = new AppTaskServerRuntimeDelivery(this.service, this.artifactStore)
    this.supervisorControls = new AppTaskServerSupervisorControls({
      service: this.service,
      artifactStore: this.artifactStore,
      runtimeDelivery: this.runtimeDelivery,
    })
    this.supervisorRuntime = new AppTaskServerSupervisorRuntimeGateway({
      service: this.service,
      runtimeDelivery: this.runtimeDelivery,
    })
    this.taskLifecycle = new AppTaskServerTaskLifecycle({
      service: this.service,
      artifactStore: this.artifactStore,
      onDevSessionUpsert: (input) => this.broadcastDevSessionUpsert(input),
    })
    this.aiManagerControlPlane = new AppTaskServerAiManagerControlPlane({
      service: this.service,
      host: this.options.host,
      directiveStore: this.aiManagerDirectiveStore,
      actionStore: this.aiManagerActionStore,
      actionRuntime: {
        appendSupervisorMessage: (url, taskId, body) =>
          this.supervisorControls.appendMessage(url, taskId, body),
        inspectRuntimeContext: (url, taskId, body) =>
          this.supervisorRuntime.inspectRuntimeContext(url, taskId, body),
        probeTool: (url, taskId, body) => this.supervisorRuntime.probeTool(url, taskId, body),
        appendSupervisorApproval: (url, taskId, body) =>
          this.supervisorControls.appendApproval(url, taskId, body),
        appendSupervisorTurn: (url, taskId, body) =>
          this.supervisorControls.appendTurn(url, taskId, body),
        appendSupervisorEvaluation: (url, taskId, body) =>
          this.supervisorControls.appendEvaluation(url, taskId, body),
        appendSupervisorQualityRun: (url, taskId, body) =>
          this.supervisorControls.appendQualityRun(url, taskId, body),
        appendSupervisorProfileControl: (url, taskId, route, body) =>
          this.supervisorControls.appendProfileControl(url, taskId, route, body),
        takeoverTurn: (url, taskId, body) =>
          this.supervisorRuntime.takeoverTurn(url, taskId, body),
      },
    })
    this.router = new AppTaskServerHttpRouter({
      host: this.options.host,
      getState: () => this.state,
      aiManagerControlPlane: this.aiManagerControlPlane,
      supervisorControls: this.supervisorControls,
      supervisorRuntime: this.supervisorRuntime,
      taskLifecycle: this.taskLifecycle,
    })
  }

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
      void this.router.handleRequest(request, response).catch((error) => {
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
