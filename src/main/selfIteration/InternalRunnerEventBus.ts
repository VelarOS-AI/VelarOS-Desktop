import { ChatStreamBroadcastBridge } from '../chat/StreamBroadcastBridge'
import { ExecutionEventBus } from '../execution/Events'

interface SelfIterationRunnerEventBusState {
  eventCounts: Record<string, number>
  textFragments: string[]
  getExecutionId: () => Nullable<string>
  setExecutionId: (value: Nullable<string>) => void
  setRuntimeError: (value: Nullable<string>) => void
}

function incrementCount(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1
}

function createSelfIterationRunnerEventBus(
  state: SelfIterationRunnerEventBusState & { sessionId: string }
): ExecutionEventBus {
  const streamBridge = new ChatStreamBroadcastBridge({ sourceSessionId: state.sessionId })

  return new ExecutionEventBus({
    agent: (event) => {
      streamBridge.handleEvent(event)
      incrementCount(state.eventCounts, event.type)
      if (event.type === 'text-delta') {
        state.textFragments.push(event.text)
      }
      if (event.type === 'runtime') {
        incrementCount(state.eventCounts, `runtime:${event.payload.kind}`)
        if (event.payload.kind === 'error' || event.payload.kind === 'aborted') {
          state.setRuntimeError(event.payload.message)
        }
        if (
          event.payload.kind === 'awaiting-confirmation' ||
          event.payload.kind === 'awaiting-input' ||
          event.payload.kind === 'aborted'
        ) {
          state.setExecutionId(event.payload.executionId ?? state.getExecutionId())
        }
      }
    },
    state: (payload) => {
      streamBridge.handleExecutionState(payload)
      incrementCount(state.eventCounts, `state:${payload.kind}`)
      if (
        payload.kind === 'awaiting-confirmation' ||
        payload.kind === 'awaiting-input' ||
        payload.kind === 'aborted'
      ) {
        state.setExecutionId(payload.executionId ?? state.getExecutionId())
      }
    },
    debug: (payload) => {
      streamBridge.handleExecutionDebug(payload)
      incrementCount(state.eventCounts, 'debug')
    },
  })
}

export { createSelfIterationRunnerEventBus }
export type { SelfIterationRunnerEventBusState }
