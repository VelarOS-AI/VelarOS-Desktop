import type { ModelMessage } from 'ai'

import type { ScopedLog } from '@velaros/core/logger'
import type {
  AutoVerificationMode,
  StreamTurnEndPayload,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import type { AutoVerificationGateResult } from '../coding'

import { createInternalFollowUpMessage } from './history'

interface SoloFinishingGateEvents {
  emitRuntime(payload: StreamTurnEndPayload): void
}

interface RunSoloFinishingGateInput<
  TToolContext,
  TEvents extends SoloFinishingGateEvents = SoloFinishingGateEvents,
> {
  turn: number
  history: ModelMessage[]
  autoVerificationMode: AutoVerificationMode
  toolContext: TToolContext
  events: TEvents
  abortSignal: AbortSignal
  emitAbort(): void
  tickLoopReminders(input: {
    mode: 'solo'
    phase: 'finishing'
    toolContext: TToolContext
    autoVerificationMode: AutoVerificationMode
  }): Promise<string[]>
  runAutomaticVerification(input: {
    mode: AutoVerificationMode
    toolContext: TToolContext
    turn: number
    events: TEvents
  }): Promise<AutoVerificationGateResult>
  consumeGuidance?: () => Nullable<ModelMessage> | Promise<Nullable<ModelMessage>>
  log: Pick<ScopedLog, 'debug' | 'info' | 'warn'>
}

type SoloFinishingGateResult =
  | {
      status: 'continue'
      reason: 'finishing-reminder' | 'verification-followup' | 'user-guidance'
    }
  | { status: 'aborted' }
  | { status: 'completed' }

async function runSoloFinishingGate<
  TToolContext,
  TEvents extends SoloFinishingGateEvents = SoloFinishingGateEvents,
>(
  input: RunSoloFinishingGateInput<TToolContext, TEvents>
): Promise<SoloFinishingGateResult> {
  const finishingReminders = await input.tickLoopReminders({
    mode: 'solo',
    phase: 'finishing',
    toolContext: input.toolContext,
    autoVerificationMode: input.autoVerificationMode,
  })
  if (finishingReminders.length > 0) {
    for (const reminder of finishingReminders) {
      input.history.push(createInternalFollowUpMessage(reminder))
    }
    input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
    input.log.debug('turn end with post-edit reminder', { turn: input.turn })
    return { status: 'continue', reason: 'finishing-reminder' }
  }

  const verificationGate = await input.runAutomaticVerification({
    mode: input.autoVerificationMode,
    toolContext: input.toolContext,
    turn: input.turn,
    events: input.events,
  })

  if (verificationGate.followupMessage) {
    input.history.push(createInternalFollowUpMessage(verificationGate.followupMessage))
    input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
    input.log.debug('turn blocked by verification gate', { turn: input.turn })
    return { status: 'continue', reason: 'verification-followup' }
  }

  if (input.abortSignal.aborted) {
    input.emitAbort()
    input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
    return { status: 'aborted' }
  }

  if (await consumeFinishingGuidance(input)) {
    input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
    input.log.debug('turn continued by user guidance', { turn: input.turn })
    return { status: 'continue', reason: 'user-guidance' }
  }

  input.events.emitRuntime(ChatRuntimeEvents.turnEnd(input.turn))
  input.log.debug('agent done', { turns: input.turn })
  return { status: 'completed' }
}

async function consumeFinishingGuidance<
  TToolContext,
  TEvents extends SoloFinishingGateEvents = SoloFinishingGateEvents,
>(
  input: RunSoloFinishingGateInput<TToolContext, TEvents>
): Promise<boolean> {
  const message = await input.consumeGuidance?.()
  if (!message) {
    return false
  }

  if (message.role !== 'user') {
    input.log.warn('ignored non-user runtime guidance message', {
      turn: input.turn,
      phase: 'before-complete',
    })
    return false
  }

  input.history.push(message)
  input.log.info('runtime guidance consumed', {
    turn: input.turn,
    phase: 'before-complete',
  })
  return true
}

export { runSoloFinishingGate }
export type { RunSoloFinishingGateInput, SoloFinishingGateEvents, SoloFinishingGateResult }
