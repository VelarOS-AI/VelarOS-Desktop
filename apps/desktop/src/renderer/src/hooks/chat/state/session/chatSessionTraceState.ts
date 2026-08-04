import type {
  SerializedMessage,
  StreamAssistantRawPayload,
  StreamTurnContextPayload,
} from '@velaros-ai/agent/protocol'
import { last,toNullable } from '@velaros-ai/core'

import type { ChatTraceEvent, ChatTraceEventKind, ChatTurnContextSnapshot } from '@hooks/chat'

import { genTraceId } from './chatSessionFactories'

export function createTraceEvent(
  kind: ChatTraceEventKind,
  payload: Omit<ChatTraceEvent, 'id' | 'kind' | 'timestamp'> = {}
): ChatTraceEvent {
  return {
    id: genTraceId(),
    kind,
    timestamp: Date.now(),
    ...payload,
  }
}

function createTurnContextSnapshot(payload: StreamTurnContextPayload): ChatTurnContextSnapshot {
  return {
    ...payload,
    recalledMemories: payload.capabilityContextAudit,
    id: genTraceId(),
    timestamp: Date.now(),
    clientRequest: null,
    assistantResponse: null,
  }
}

export function appendTurnContext(
  turnContexts: ChatTurnContextSnapshot[],
  payload: StreamTurnContextPayload,
  clientRequest: Nullable<SerializedMessage[]>
): ChatTurnContextSnapshot[] {
  const existing = turnContexts.find((context) => context.turn === payload.turn)
  const snapshot = {
    ...createTurnContextSnapshot(payload),
    clientRequest: toNullable(clientRequest ?? existing?.clientRequest),
    assistantResponse: toNullable(existing?.assistantResponse),
  }
  const next = turnContexts.filter((context) => context.turn !== payload.turn)
  next.push(snapshot)
  return next.slice(-24)
}

export function appendAssistantRaw(
  turnContexts: ChatTurnContextSnapshot[],
  payload: StreamAssistantRawPayload
): ChatTurnContextSnapshot[] {
  const hasExisting = turnContexts.some((context) => context.turn === payload.turn)

  if (!hasExisting) {
    const fallbackSnapshot: ChatTurnContextSnapshot = {
      id: genTraceId(),
      timestamp: Date.now(),
      turn: payload.turn,
      roleId: null,
      roleLabel: null,
      roleDescription: null,
      workflowType: null,
      roleExpectedOutput: null,
      activeSkillMarkdown: null,
      roleRouteNote: null,
      roleRuntimeModel: null,
      systemPrompt: '',
      devEnvironmentContext: null,
      stableCutoff: 0,
      promptSegments: [],
      skippedPromptSegments: [],
      recalledMemories: [],
      messages: [],
      allowedTools: [],
      enabledToolCategories: [],
      contextPhaseTelemetry: {
        phase: 'operational',
        reason: 'existing-conversation-history',
        systemPromptChars: 0,
        allowedToolCount: 0,
        toolSchemaChars: 0,
        estimatedToolSchemaTokens: 0,
      },
      toolSchemaTelemetry: null,
      runProfileTelemetry: null,
      toolAllocatorTelemetry: null,
      turnPlanningTelemetry: null,
      clientRequest: null,
      assistantResponse: payload.content,
    }
    return [...turnContexts, fallbackSnapshot].slice(-24)
  }

  return turnContexts.map((context) =>
    context.turn === payload.turn
      ? {
          ...context,
          assistantResponse: payload.content,
        }
      : context
  )
}

function getTraceFingerprint(event: ChatTraceEvent): string {
  return [
    event.kind,
    event.turn ?? '',
    event.toolCallId ?? '',
    event.toolName ?? '',
    event.summary ?? '',
    event.error ?? '',
  ].join('::')
}

export function appendTraceEvent(trace: ChatTraceEvent[], event: ChatTraceEvent): ChatTraceEvent[] {
  const lastEvent = last(trace)

  if (lastEvent && getTraceFingerprint(lastEvent) === getTraceFingerprint(event)) return trace

  return [...trace, event]
}
