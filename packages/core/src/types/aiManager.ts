import type {
  SelfIterationRuntimeContextProbeResult,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorTakeoverActionRoute,
  SelfIterationSupervisorTakeoverIntent,
  SelfIterationSupervisorTakeoverTurnResult,
  SelfIterationTaskExecutionProfile,
  SelfIterationTaskPermissionProfile,
  SelfIterationTaskPluginProfile,
  SelfIterationTaskSupervisorProfile,
} from './selfIteration'

export type AiManagerBackendId = 'self-iteration'

export type AiManagerActorKind = 'external-ai' | 'internal-ai' | 'voice-user' | 'human' | 'system'

export type AiManagerTargetKind = 'global-system' | 'workspace' | 'session' | 'self-iteration-task'

export type AiManagerDirectiveIntent =
  | SelfIterationSupervisorTakeoverIntent
  | 'configure'
  | 'monitor'

export type AiManagerTransportKind = 'app-http' | 'local-cli' | 'mcp-tool'

export interface AiManagerActor {
  id: string
  kind: AiManagerActorKind
  label?: string
}

export interface AiManagerTarget {
  kind: AiManagerTargetKind
  workspaceRoot?: string
  taskId?: string
  runId?: string
  sessionId?: string
}

export interface AiManagerProfileOverlay {
  executionProfile?: SelfIterationTaskExecutionProfile
  pluginProfile?: SelfIterationTaskPluginProfile
  permissionProfile?: SelfIterationTaskPermissionProfile
  supervisorProfile?: SelfIterationTaskSupervisorProfile
}

export interface AiManagerDirectiveRequest extends AiManagerProfileOverlay {
  target: AiManagerTarget
  actor?: AiManagerActor
  instruction: string
  intent?: AiManagerDirectiveIntent
  observations?: string[]
  completedActions?: string[]
  includeSystemPrompt?: boolean
  includeToolSchemas?: boolean
  preferLiveContext?: boolean
  recordEvent?: boolean
  metadata?: Record<string, unknown>
}

export interface AiManagerCapability {
  id: string
  title: string
  description: string
  backend: AiManagerBackendId
  action: SelfIterationSupervisorControlAction
  targetKinds: AiManagerTargetKind[]
  transports: AiManagerTransportKind[]
  route: SelfIterationSupervisorTakeoverActionRoute
}

export interface AiManagerManifest {
  schemaVersion: 1
  kind: 'velaros.aiManagerManifest'
  generatedAt: string
  managerId: 'velaros-ai-manager'
  title: string
  description: string
  backends: Array<{
    id: AiManagerBackendId
    title: string
    description: string
    targetKinds: AiManagerTargetKind[]
  }>
  transports: Array<{
    kind: AiManagerTransportKind
    description: string
    entrypoint: string
  }>
  capabilities: AiManagerCapability[]
  policy: {
    auditRequired: boolean
    directiveEntryAction: 'takeover-turn'
    defaultActor: AiManagerActor
    supportedIntents: AiManagerDirectiveIntent[]
  }
}

export interface AiManagerDirectiveResult {
  schemaVersion: 1
  kind: 'velaros.aiManagerDirectiveResult'
  generatedAt: string
  directiveId: string
  managerId: 'velaros-ai-manager'
  backend: AiManagerBackendId
  actor: AiManagerActor
  target: AiManagerTarget
  instruction: string
  intent: AiManagerDirectiveIntent
  runtimeContext: Nullable<SelfIterationRuntimeContextProbeResult>
  takeoverTurn: Nullable<SelfIterationSupervisorTakeoverTurnResult>
  actionRoutes: SelfIterationSupervisorTakeoverActionRoute[]
  nextActions: string[]
}

export interface AiManagerActionRequest extends AiManagerProfileOverlay {
  target: AiManagerTarget
  actor?: AiManagerActor
  action?: SelfIterationSupervisorControlAction
  capabilityId?: string
  directiveId?: string
  params?: Record<string, unknown>
  metadata?: Record<string, unknown>
}

export interface AiManagerActionResult {
  schemaVersion: 1
  kind: 'velaros.aiManagerActionResult'
  generatedAt: string
  actionId: string
  directiveId: Nullable<string>
  managerId: 'velaros-ai-manager'
  backend: AiManagerBackendId
  actor: AiManagerActor
  target: AiManagerTarget
  action: SelfIterationSupervisorControlAction
  capabilityId: string
  status: 'completed'
  outputKind: string
  output: unknown
  nextActions: string[]
}

export type AiManagerDirectiveStatus = 'started' | 'completed' | 'failed'

export interface AiManagerDirectiveError {
  code: string
  message: string
}

export interface AiManagerDirectiveArtifacts {
  recordJson: string
}

export interface AiManagerDirectiveRecord {
  schemaVersion: 1
  kind: 'velaros.aiManagerDirectiveRecord'
  generatedAt: string
  directiveId: string
  managerId: 'velaros-ai-manager'
  backend: AiManagerBackendId
  status: AiManagerDirectiveStatus
  createdAt: string
  updatedAt: string
  completedAt: Nullable<string>
  actor: AiManagerActor
  target: AiManagerTarget
  instruction: string
  intent: AiManagerDirectiveIntent
  request: AiManagerDirectiveRequest
  result: Nullable<AiManagerDirectiveResult>
  error: Nullable<AiManagerDirectiveError>
  artifacts: AiManagerDirectiveArtifacts
}

export interface AiManagerDirectiveHistory {
  schemaVersion: 1
  kind: 'velaros.aiManagerDirectiveHistory'
  generatedAt: string
  workspaceRoot: string
  limit: number
  recordCount: number
  records: AiManagerDirectiveRecord[]
}

export interface AiManagerActionArtifacts {
  recordJson: string
}

export interface AiManagerActionRecord {
  schemaVersion: 1
  kind: 'velaros.aiManagerActionRecord'
  generatedAt: string
  actionId: string
  directiveId: Nullable<string>
  managerId: 'velaros-ai-manager'
  backend: AiManagerBackendId
  status: AiManagerDirectiveStatus
  createdAt: string
  updatedAt: string
  completedAt: Nullable<string>
  actor: AiManagerActor
  target: AiManagerTarget
  action: SelfIterationSupervisorControlAction
  capabilityId: string
  request: AiManagerActionRequest
  result: Nullable<AiManagerActionResult>
  error: Nullable<AiManagerDirectiveError>
  artifacts: AiManagerActionArtifacts
}

export interface AiManagerActionHistory {
  schemaVersion: 1
  kind: 'velaros.aiManagerActionHistory'
  generatedAt: string
  workspaceRoot: string
  limit: number
  recordCount: number
  records: AiManagerActionRecord[]
}

export interface AiManagerHistoryRequest {
  workspaceRoot: string
  taskId?: string
  actorId?: string
  directiveId?: string
  limit?: number
}

export interface AiManagerHistoryChangedEvent {
  schemaVersion: 1
  kind: 'velaros.aiManagerHistoryChanged'
  generatedAt: string
  workspaceRoot: string
  backend: AiManagerBackendId
  recordKind: 'directive' | 'action'
  recordId: string
  directiveId: Nullable<string>
  actionId: Nullable<string>
  taskId: Nullable<string>
  actorId: string
  status: AiManagerDirectiveStatus
  target: AiManagerTarget
}
