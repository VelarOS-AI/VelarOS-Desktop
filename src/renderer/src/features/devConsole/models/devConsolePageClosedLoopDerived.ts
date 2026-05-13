import type { SelfIterationEventRecord } from '@shared/types'
import {
  readClosedLoopStage,
  type ClosedLoopStageSnapshot,
} from '@/features/devConsole/devConsoleClosedLoopStage.utils'

export function pickLatestClosedLoopStageFromEvents(
  events: readonly SelfIterationEventRecord[]
): ClosedLoopStageSnapshot | null {
  for (const event of events) {
    const stage = readClosedLoopStage(event.payload.stage)
    if (stage) {
      return {
        stage,
        summary: event.summary,
        createdAt: event.createdAt,
      }
    }
  }

  return null
}
