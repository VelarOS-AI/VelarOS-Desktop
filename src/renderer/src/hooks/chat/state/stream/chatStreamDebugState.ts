import type { SerializedMessage, StreamDebugPayload } from '@shared/types'
import { estimateContextUsage } from '@shared/utils/contextUsage'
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

  const model = payload.roleRuntimeModel?.model ?? session.selectedModel
  const toolSchemaReserveChars =
    payload.toolSchemaTelemetry?.currentSerializedChars ?? payload.allowedTools.length * 800
  const contextUsageToolOptions =
    !payload.allowedTools.isEmpty || !payload.enabledToolCategories.isEmpty
      ? {
          extraContext: {
            allowedTools: payload.allowedTools,
            enabledToolCategories: payload.enabledToolCategories,
            toolSchemaTelemetry: payload.toolSchemaTelemetry,
            runProfileTelemetry: payload.runProfileTelemetry,
          },
          extraEstimatedChars: toolSchemaReserveChars,
          extraEstimatedTokens: Math.ceil(toolSchemaReserveChars / 4),
        }
      : {}

  return {
    ...session,
    updatedAt: Date.now(),
    runtime: {
      ...session.runtime,
      isContextCompacting: false,
      lastContextUsageEstimate: {
        ...estimateContextUsage(
          model,
          payload.systemPrompt,
          payload.messages,
          {
            contextWindow: payload.roleRuntimeModel?.contextWindow,
            ...contextUsageToolOptions,
          }
        ),
        model,
        timestamp: Date.now(),
      },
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
