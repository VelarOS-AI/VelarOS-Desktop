import { AgentRuntimeEvents } from '@velaros/agent-runtime'
import type { ScopedLog } from '@velaros/core/logger'
import {
  AgentModelRuntime,
  type AgentProvider,
  type ResolvedAgentModelRuntime,
} from '@velaros/model-runtime'

import type { ExecutionEventBus } from '../../execution/Events'

/**
 * Main-process agent runtime bridge.
 *
 * Model selection/provider creation lives in @velaros/model-runtime; loop event mapping lives in
 * @velaros/agent-runtime. This class only combines those capabilities for main-process wiring.
 */
class ModelRuntime extends AgentModelRuntime {
  private readonly runtimeEvents = new AgentRuntimeEvents()

  public handleStreamError(
    error: unknown,
    turn: number,
    abortSignal: AbortSignal,
    events: ExecutionEventBus,
    log: ScopedLog
  ): void {
    this.runtimeEvents.handleStreamError(error, turn, abortSignal, events, log)
  }

  public emitMaxStepsReached(steps: number, events: ExecutionEventBus, log: ScopedLog): void {
    this.runtimeEvents.emitMaxStepsReached(steps, events, log)
  }

  public emitDone(events: ExecutionEventBus): void {
    this.runtimeEvents.emitDone(events)
  }

  public emitContextCompaction(
    input: {
      turn: number
      estimatedTokensBefore: number
      estimatedTokensAfter: number
      percentBefore: number
      percentAfter: number
      removedMessages: number
      passes: number
      targetPercent: number
    },
    events: ExecutionEventBus
  ): void {
    this.runtimeEvents.emitContextCompaction(input, events)
  }

  public emitAbort(events: ExecutionEventBus, message = '运行被终止'): void {
    this.runtimeEvents.emitAbort(events, message)
  }
}

export { ModelRuntime }
export type { AgentProvider, ResolvedAgentModelRuntime as ResolvedAgentRuntime }
export { ModelRuntime as AgentRuntimeHelper }
