import type {
  SerializedMessage,
  StreamAssistantRawPayload,
  StreamTurnContextPayload,
} from '@shared/types'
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
    clientRequest: (<T,>(value: T) => (isPresent(value) ? value : null))(clientRequest ?? existing?.clientRequest),
    assistantResponse: (isPresent(existing?.assistantResponse) ? existing?.assistantResponse : null),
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
    return [
      ...turnContexts,
      {
        id: genTraceId(),
        timestamp: Date.now(),
        turn: payload.turn,
        roleId: null,
        roleLabel: null,
        roleDescription: null,
        workflowType: null,
        roleExpectedOutput: null,
        roleSkillMarkdown: null,
        roleRouteNote: null,
        roleRuntimeModel: null,
        systemPrompt: '',
        devEnvironmentContext: null,
        stableCutoff: 0,
        promptSegments: [],
        skippedPromptSegments: [],
        messages: [],
        allowedTools: [],
        enabledToolCategories: [],
        clientRequest: null,
        assistantResponse: payload.content,
      },
    ].slice(-24)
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
  const lastEvent = trace.last

  if (lastEvent && getTraceFingerprint(lastEvent) === getTraceFingerprint(event)) {
    return trace
  }

  return [...trace, event]
}
