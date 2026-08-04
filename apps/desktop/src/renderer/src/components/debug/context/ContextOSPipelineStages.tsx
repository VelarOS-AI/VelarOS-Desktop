import type { AppLocale, ChatContextPipelineStageRun } from '@velaros-ai/agent/protocol'
import { isFiniteNumber } from '@velaros-ai/core'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import type { ReactElement } from 'react'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

export function ContextOSPipelineStages({
  stages,
}: {
  stages: ChatContextPipelineStageRun[]
}): ReactElement {
  return (
    <div className={styles.stageList}>
      {stages.map((stage) => {
        const statusClassName =
          stage.status === 'completed'
            ? styles.stageCompleted
            : stage.status === 'skipped'
              ? styles.stageSkipped
              : styles.stagePending

        return (
          <div key={stage.id} className={`${styles.stageRow} ${statusClassName}`}>
            <span className={styles.stageDot} aria-hidden />
            <div className={styles.stageBody}>
              <Text className={styles.stageTitle}>{stage.id}</Text>
              <Text className={styles.stageMeta}>
                {stage.status}
                {stage.required ? ' · required' : ' · optional'}
                {stage.reason ? ` · ${stage.reason}` : ''}
              </Text>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function formatContextDebugTimestamp(
  locale: AppLocale,
  timestamp: LooseOptional<number>
): string {
  return isFiniteNumber(timestamp) ? new Date(timestamp).toLocaleString(locale) : '-'
}
