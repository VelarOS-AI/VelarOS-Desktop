import type { IncomingMessage, ServerResponse } from 'node:http'

import type { SelfIterationAppTaskServerState } from './AppTaskServer'
import type { AppTaskServerAiManagerControlPlane } from './AppTaskServerAiManagerControlPlane'
import {
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
} from './AppTaskServerRequest'
import {
  matchTaskAppendMessage,
  matchTaskApproval,
  matchTaskId,
  matchTaskProfileControl,
  matchTaskQuality,
  matchTaskRuntimeContext,
  matchTaskSupervisorEvaluation,
  matchTaskSupervisorEvents,
  matchTaskSupervisorTurn,
  matchTaskTakeoverTurn,
  matchTaskToolProbe,
} from './AppTaskServerRoutes'
import type { AppTaskServerSupervisorControls } from './AppTaskServerSupervisorControls'
import type { AppTaskServerSupervisorRuntimeGateway } from './AppTaskServerSupervisorRuntimeGateway'
import type { AppTaskServerTaskLifecycle } from './AppTaskServerTaskLifecycle'

interface AppTaskServerHttpRouterOptions {
  host: string
  getState(): SelfIterationAppTaskServerState
  aiManagerControlPlane: AppTaskServerAiManagerControlPlane
  supervisorControls: AppTaskServerSupervisorControls
  supervisorRuntime: AppTaskServerSupervisorRuntimeGateway
  taskLifecycle: AppTaskServerTaskLifecycle
}

const AppTaskServerHealthRoutes = [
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
]

const AppTaskServerHealthNotes = [
  'This gateway runs inside the VelarOS main process and can execute the internal AI runner.',
  'Bind only to localhost unless an authenticated local proxy is placed in front of it.',
]

class AppTaskServerHttpRouter {
  constructor(private readonly options: AppTaskServerHttpRouterOptions) {}

  public async handleRequest(
    request: IncomingMessage,
    response: ServerResponse
  ): Promise<void> {
    const url = new URL(request.url ?? '/', `http://${this.options.host}`)

    if (url.pathname === '/health') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      jsonResponse(response, 200, {
        ok: true,
        kind: 'velaros.selfIterationAppTaskGateway',
        schemaVersion: 1,
        state: this.options.getState(),
        routes: AppTaskServerHealthRoutes,
        notes: AppTaskServerHealthNotes,
      })
      return
    }

    if (url.pathname === '/ai-manager/manifest') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      jsonResponse(response, 200, {
        ok: true,
        manifest: this.options.aiManagerControlPlane.getManifest(),
      })
      return
    }

    if (url.pathname === '/ai-manager/actions') {
      if (request.method === 'GET') {
        jsonResponse(response, 200, {
          ok: true,
          history: this.options.aiManagerControlPlane.listActions(url),
        })
        return
      }
      if (request.method !== 'POST') return methodNotAllowed(response, ['GET', 'POST'])
      const body = await readJsonBody(request)
      const action = await this.options.aiManagerControlPlane.executeAction(body)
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
          history: this.options.aiManagerControlPlane.listDirectives(url),
        })
        return
      }
      if (request.method !== 'POST') return methodNotAllowed(response, ['GET', 'POST'])
      const body = await readJsonBody(request)
      const directive = await this.options.aiManagerControlPlane.executeDirective(body)
      jsonResponse(response, 200, {
        ok: true,
        directive,
      })
      return
    }

    if (url.pathname === '/tasks/latest') {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      jsonResponse(response, 200, {
        ok: true,
        ...this.options.taskLifecycle.readLatestStatus(url),
      })
      return
    }

    if (url.pathname === '/tasks/plan') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      jsonResponse(response, 200, {
        ok: true,
        ...this.options.taskLifecycle.planTask(body),
      })
      return
    }

    if (url.pathname === '/tasks/prepare') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      jsonResponse(response, 200, {
        ok: true,
        ...this.options.taskLifecycle.prepareTask(body),
      })
      return
    }

    if (url.pathname === '/tasks/execute') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      jsonResponse(response, 200, {
        ok: true,
        ...(await this.options.taskLifecycle.executeTask(body)),
      })
      return
    }

    const appendMessageTaskId = matchTaskAppendMessage(url.pathname)
    if (appendMessageTaskId) {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      const control = this.options.supervisorControls.appendMessage(
        url,
        appendMessageTaskId,
        body
      )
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
      const probe = await this.options.supervisorRuntime.probeTool(url, toolProbeTaskId, body)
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
      const runtimeContext = await this.options.supervisorRuntime.inspectRuntimeContext(
        url,
        runtimeContextTaskId,
        body
      )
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
      const takeoverTurn = await this.options.supervisorRuntime.takeoverTurn(
        url,
        takeoverTurnTaskId,
        body
      )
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
      const control = this.options.supervisorControls.appendApproval(url, approvalTaskId, body)
      jsonResponse(response, 200, {
        ok: true,
        control,
      })
      return
    }

    const supervisorEventsTaskId = matchTaskSupervisorEvents(url.pathname)
    if (supervisorEventsTaskId) {
      if (request.method !== 'GET') return methodNotAllowed(response, ['GET'])
      const stream = this.options.supervisorRuntime.readEventStream(url, supervisorEventsTaskId)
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
      const control = this.options.supervisorControls.appendTurn(url, supervisorTurnTaskId, body)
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
      const control = this.options.supervisorControls.appendEvaluation(
        url,
        supervisorEvaluationTaskId,
        body
      )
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
      const control = this.options.supervisorControls.appendQualityRun(url, qualityTaskId, body)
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
      const control = this.options.supervisorControls.appendProfileControl(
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
      jsonResponse(response, 200, {
        ok: true,
        ...this.options.taskLifecycle.readTaskStatus(url, taskId),
      })
      return
    }

    if (url.pathname === '/runs/events') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      jsonResponse(response, 200, {
        ok: true,
        ...this.options.taskLifecycle.readRunEventTail(body),
      })
      return
    }

    if (url.pathname === '/runs/abort') {
      if (request.method !== 'POST') return methodNotAllowed(response, ['POST'])
      const body = await readJsonBody(request)
      jsonResponse(response, 200, {
        ok: true,
        ...this.options.taskLifecycle.abortRun(body),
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

export { AppTaskServerHttpRouter }
export type { AppTaskServerHttpRouterOptions }
