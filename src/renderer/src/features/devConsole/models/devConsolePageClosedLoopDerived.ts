import type { SelfIterationEventRecord } from '@shared/types'
import {
  type ClosedLoopStageSnapshot,
  readClosedLoopStage,
} from '@/features/devConsole/devConsoleClosedLoopStage.utils'

export function pickLatestClosedLoopStageFromEvents(
  events: readonly SelfIterationEventRecord[]
): Nullable<ClosedLoopStageSnapshot> {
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
