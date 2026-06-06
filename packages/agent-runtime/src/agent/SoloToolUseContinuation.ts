import type { ModelMessage } from 'ai'

import { AgentTurnCapWindDownMargin } from '@velaros/core/constants/subAgent'
import type { ScopedLog } from '@velaros/core/logger'
import type {
  AutoVerificationMode,
  StreamTurnEndPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import { createInternalFollowUpMessage } from './history'
import {
  markToolSpaceBootstrapDiscoverySatisfied,
  type ToolSpaceBootstrapState,
} from './ToolSpaceBootstrapPlanner'

interface SoloToolUseContinuationEvents {
  emitRuntime(payload: StreamTurnEndPayload): void
}

interface SoloToolUseContinuationToolChoice {
  type: 'tool'
  toolName: string
}

interface RunSoloToolUseContinuationInput<
  TExecutor,
  TToolContext,
  TEvents extends SoloToolUseContinuationEvents = SoloToolUseContinuationEvents,
> {
  turn: number
  history: ModelMessage[]
  executor: TExecutor
  bootstrapToolChoice: SoloToolUseContinuationToolChoice | null | undefined
  getBootstrapState(): ToolSpaceBootstrapState
  setBootstrapState(state: ToolSpaceBootstrapState): void
  appendToolResultsToHistory(history: ModelMessage[], executor: TExecutor): Promise<void>
  autoVerificationMode: AutoVerificationMode
  toolContext: TToolContext
  tickLoopReminders(input: {
    mode: 'solo'
    phase: 'after-tool'
    toolContext: TToolContext
    autoVerificationMode: AutoVerificationMode
  }): Promise<string[]>
  windDownInjected: boolean
  postWindDownTurns: number
  hardCap: number
  turnCapDisabled?: boolean
  events: TEvents
  log: Pick<ScopedLog, 'debug' | 'warn'>
}

type SoloToolUseContinuationResult =
  | { status: 'continue'; postWindDownTurns: number }
  | { status: 'completed'; reason: 'wind-down-cap'; postWindDownTurns: number }

async function runSoloToolUseContinuation<
  TExecutor,
  TToolContext,
  TEvents extends SoloToolUseContinuationEvents = SoloToolUseContinuationEvents,
>(
  input: RunSoloToolUseContinuationInput<TExecutor, TToolContext, TEvents>
): Promise<SoloToolUseContinuationResult> {
  if (input.bootstrapToolChoice) {
    input.setBootstrapState(
      markToolSpaceBootstrapDiscoverySatisfied(input.getBootstrapState())
    )
  }

  await input.appendToolResultsToHistory(input.history, input.executor)

  const afterToolReminders = await input.tickLoopReminders({
    mode: 'solo',
    phase: 'after-tool',
    toolContext: input.toolContext,
    autoVerificationMode: input.autoVerificationMode,
  })
  for (const reminder of afterToolReminders) {
    input.history.push(createInternalFollowUpMessage(reminder))
  }

  let postWindDownTurns = input.postWindDownTurns
  if (input.windDownInjected && !input.turnCapDisabled) {
    postWindDownTurns += 1
    if (postWindDownTurns >= AgentTurnCapWindDownMargin) {
      input.log.warn('solo loop hit hidden turn cap; forcing stop', {
        turn: input.turn,
        hardCap: input.hardCap,
      })
      input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
      return { status: 'completed', reason: 'wind-down-cap', postWindDownTurns }
    }
  }

  input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
  input.log.debug('turn end', { turn: input.turn })
  return { status: 'continue', postWindDownTurns }
}

export { runSoloToolUseContinuation }
export type {
  RunSoloToolUseContinuationInput,
  SoloToolUseContinuationEvents,
  SoloToolUseContinuationResult,
}
