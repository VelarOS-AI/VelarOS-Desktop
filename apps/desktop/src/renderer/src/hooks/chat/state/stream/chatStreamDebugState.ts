import type { SerializedMessage, StreamDebugPayload } from '@velaros-ai/core/types'

import type { ChatSession } from '@hooks/chat'

import {
  appendAssistantRaw,
  appendTraceEvent,
  appendTurnContext,
  createTraceEvent,
} from '../session/chatSessionState'

export function applyDebugPayloadToSession(
  session: ChatSession,
  payload: StreamDebugPayload,
  clientRequest: Nullable<SerializedMessage[]>
): ChatSession {
  switch (payload.kind) {
    case 'assistant-raw':
      return {
        ...session,
        updatedAt: Date.now(),
        turnContexts: appendAssistantRaw(session.turnContexts, payload),
      }
    case 'execution-graph':
      return {
        ...session,
        updatedAt: Date.now(),
        executionGraph: payload,
      }
    default:
      break
  }

  return {
    ...session,
    updatedAt: Date.now(),
    runtime: {
      ...session.runtime,
      isContextCompacting: false,
    },
    turnContexts: appendTurnContext(session.turnContexts, payload, clientRequest),
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('turn-context', {
        turn: payload.turn,
        summary: undefined,
      })
    ),
  }
}
