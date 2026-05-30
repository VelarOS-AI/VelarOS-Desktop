import { AppError } from '@shared/error'
import type {
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorSetExecutionProfileRequest,
  SelfIterationSupervisorSetPermissionProfileRequest,
  SelfIterationSupervisorSetPluginProfileRequest,
} from '@shared/types'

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

function decodeTaskId(encodedTaskId: string): string {
  try {
    return decodeURIComponent(encodedTaskId)
  } catch (error) {
    throw new AppError('VALIDATION', 'Invalid URL encoded task id.', error)
  }
}

function matchTaskRoute(pathname: string, suffix = ''): Nullable<string> {
  const match = new RegExp(`^/tasks/([^/]+)${suffix}$`).exec(pathname)
  return match ? decodeTaskId(match[1]) : null
}

function matchTaskId(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname)
}

function matchTaskAppendMessage(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/append-message')
}

function matchTaskToolProbe(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/tool-probe')
}

function matchTaskRuntimeContext(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/runtime-context')
}

function matchTaskTakeoverTurn(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/takeover-turn')
}

function matchTaskApproval(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/approval')
}

function matchTaskQuality(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/quality')
}

function matchTaskSupervisorTurn(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/supervisor-turn')
}

function matchTaskSupervisorEvaluation(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/supervisor-evaluation')
}

function matchTaskSupervisorEvents(pathname: string): Nullable<string> {
  return matchTaskRoute(pathname, '/supervisor-events')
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

  return {
    taskId: decodeTaskId(encodedTaskId),
    route,
  }
}

export {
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
  profileControlRuntimeSkippedReason,
  SupervisorProfileControlRoutes,
}
export type {
  SelfIterationSupervisorProfileControlRequest,
  SelfIterationSupervisorProfileControlRoute,
}
