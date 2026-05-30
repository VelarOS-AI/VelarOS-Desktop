import { AppError } from '@shared/error'
import type {
  AiManagerActionRequest,
  AiManagerActor,
  AiManagerDirectiveRequest,
  SelfIterationSupervisorControlAction,
  SelfIterationSupervisorTakeoverIntent,
} from '@shared/types'

import { DefaultAiManagerActor } from '../aiManager/SelfIterationControlPlane'

import {
  optionalBooleanValue,
  optionalPlainObjectValue,
  optionalStringArrayValue,
  optionalStringValue,
  optionalTypedPlainObjectValue,
  requireStringValue,
} from './AppTaskServerRequest'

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

function normalizeAiManagerAction(body: Record<string, unknown>): AiManagerActionRequest {
  const target = optionalPlainObjectValue(body.target, 'target') ?? {}
  const actor = normalizeAiManagerActor(optionalPlainObjectValue(body.actor, 'actor'))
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

function normalizeAiManagerDirective(body: Record<string, unknown>): AiManagerDirectiveRequest {
  const target = optionalPlainObjectValue(body.target, 'target') ?? {}
  const actor = normalizeAiManagerActor(optionalPlainObjectValue(body.actor, 'actor'))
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
    preferLiveContext: toOptional(optionalBooleanValue(body.preferLiveContext, 'preferLiveContext')),
    recordEvent: toOptional(optionalBooleanValue(body.recordEvent, 'recordEvent')),
    metadata: toOptional(optionalPlainObjectValue(body.metadata, 'metadata')),
  }
}

function normalizeAiManagerActor(actor: Nullable<Record<string, unknown>>): AiManagerActor {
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

function resolveAiManagerAction(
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

function buildAiManagerActionBody(request: AiManagerActionRequest): Record<string, unknown> {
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

function optionalAiManagerTakeoverIntent(
  intent: Nullable<string>
): Nullable<SelfIterationSupervisorTakeoverIntent> {
  return intent && (TakeoverIntents as readonly string[]).includes(intent)
    ? (intent as SelfIterationSupervisorTakeoverIntent)
    : null
}

function resolveAiManagerDirectiveTakeoverIntent(
  intent: AiManagerDirectiveRequest['intent']
): SelfIterationSupervisorTakeoverIntent {
  return optionalAiManagerTakeoverIntent(toNullable(intent)) ?? 'inspect'
}

export {
  buildAiManagerActionBody,
  normalizeAiManagerAction,
  normalizeAiManagerDirective,
  optionalAiManagerTakeoverIntent,
  resolveAiManagerAction,
  resolveAiManagerDirectiveTakeoverIntent,
}
