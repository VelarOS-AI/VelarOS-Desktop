import type { ModelMessage } from 'ai'

import type { ScopedLog } from '@velaros/core/logger'

type SoloRuntimeGuidancePhase = 'turn-start' | 'before-complete'

interface ConsumeSoloRuntimeGuidanceInput {
  turn: number
  phase: SoloRuntimeGuidancePhase
  history: ModelMessage[]
  consumeGuidance?: () => Nullable<ModelMessage> | Promise<Nullable<ModelMessage>>
  log: Pick<ScopedLog, 'info' | 'warn'>
}

type SoloRuntimeGuidanceResult =
  | { consumed: true; reason: 'user-guidance' }
  | { consumed: false; reason: 'none' | 'non-user-message' }

async function consumeSoloRuntimeGuidance(
  input: ConsumeSoloRuntimeGuidanceInput
): Promise<SoloRuntimeGuidanceResult> {
  const message = await input.consumeGuidance?.()
  if (!message) {
    return { consumed: false, reason: 'none' }
  }

  if (message.role !== 'user') {
    input.log.warn('ignored non-user runtime guidance message', {
      turn: input.turn,
      phase: input.phase,
    })
    return { consumed: false, reason: 'non-user-message' }
  }

  input.history.push(message)
  input.log.info('runtime guidance consumed', { turn: input.turn, phase: input.phase })
  return { consumed: true, reason: 'user-guidance' }
}

export { consumeSoloRuntimeGuidance }
export type {
  ConsumeSoloRuntimeGuidanceInput,
  SoloRuntimeGuidancePhase,
  SoloRuntimeGuidanceResult,
}
