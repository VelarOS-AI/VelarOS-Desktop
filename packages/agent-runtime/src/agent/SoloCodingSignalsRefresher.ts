import type { ModelMessage } from 'ai'

import { isPresent } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { ScopedLog } from '@velaros/core/logger'
import type { StreamPhasePayload } from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import type { CodingContextSignals } from './CodingContext'

// 每隔多少轮触发一次 codingSignals 刷新。3 在“信号过期”和“重复 IO”之间做折中。
const SoloCodingSignalsRefreshIntervalTurns = 3

interface SoloCodingSignalsRefreshEvents {
  emitRuntime(payload: StreamPhasePayload): void
}

interface RefreshSoloCodingSignalsForTurnInput<TSignals = CodingContextSignals> {
  currentSignals: Nullable<TSignals>
  turn: number
  history: ModelMessage[]
  refreshCodingSignals?: (history: ModelMessage[]) => Promise<Nullable<TSignals>>
  events: SoloCodingSignalsRefreshEvents
  log: Pick<ScopedLog, 'info' | 'warn'>
}

async function refreshSoloCodingSignalsForTurn<TSignals = CodingContextSignals>(
  input: RefreshSoloCodingSignalsForTurnInput<TSignals>
): Promise<Nullable<TSignals>> {
  const needsInitialOperationalHydration = input.turn > 1 && !isPresent(input.currentSignals)
  const scheduledRefresh =
    input.turn > 1 && (input.turn - 1) % SoloCodingSignalsRefreshIntervalTurns === 0
  if (
    !input.refreshCodingSignals ||
    input.turn <= 1 ||
    (!needsInitialOperationalHydration && !scheduledRefresh)
  )
    return input.currentSignals

  try {
    const refreshStartedAt = Date.now()
    input.events.emitRuntime(ChatRuntimeEvents.phase('collecting-context'))
    input.log.info('coding context refresh start', { turn: input.turn })
    const refreshed = await input.refreshCodingSignals(input.history)
    if (isPresent(refreshed)) {
      input.log.info('coding context refresh end', {
        turn: input.turn,
        refreshed: true,
        durationMs: Date.now() - refreshStartedAt,
      })
      return refreshed
    }

    input.log.info('coding context refresh end', {
      turn: input.turn,
      refreshed: false,
      durationMs: Date.now() - refreshStartedAt,
    })
  } catch (error) {
    input.log.warn('刷新编码信号失败', {
      turn: input.turn,
      error: AppError.getMessage(error),
    })
  }

  return input.currentSignals
}

export { refreshSoloCodingSignalsForTurn, SoloCodingSignalsRefreshIntervalTurns }
export type { RefreshSoloCodingSignalsForTurnInput, SoloCodingSignalsRefreshEvents }
