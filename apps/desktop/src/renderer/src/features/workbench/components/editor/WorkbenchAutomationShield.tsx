import { SparkleIcon, XIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import type { WorkbenchEditorAutomationState } from '@velaros/workbench/models/editor/workbenchEditorAutomation'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface WorkbenchAutomationShieldProps {
  state: WorkbenchEditorAutomationState
  onExit: () => void
}

function resolveAutomationPhaseLabel(
  phase: WorkbenchEditorAutomationState['phase'],
  t: ReturnType<typeof useWorkbenchI18n>['t']
): string {
  switch (phase) {
    case 'deleting':
      return t('workbench.aiAutomationDeleting')
    case 'typing':
      return t('workbench.aiAutomationTyping')
    case 'saving':
      return t('workbench.aiAutomationSaving')
    case 'finishing':
      return t('workbench.aiAutomationFinishing')
    default:
      return t('workbench.aiAutomationPreparing')
  }
}

export function WorkbenchAutomationShield({
  state,
  onExit,
}: WorkbenchAutomationShieldProps): ReactElement {
  const { t } = useWorkbenchI18n()
  const progress = Math.max(0, Math.min(100, Math.round(state.progress * 100)))

  return (
    <div
      className={styles.aiAutomationShield}
      data-phase={state.phase}
      role="status"
      aria-live="polite"
      aria-label={t('workbench.aiAutomationTitle')}
    >
      <div className={styles.aiAutomationScanLine} aria-hidden="true" />
      <div className={styles.aiAutomationHud}>
        <div className={styles.aiAutomationPulse} aria-hidden="true">
          <SparkleIcon size={16} weight="fill" />
        </div>
        <div className={styles.aiAutomationCopy}>
          <div className={styles.aiAutomationTitleRow}>
            <span className={styles.aiAutomationTitle}>
              {t('workbench.aiAutomationTitle')}
            </span>
            <span className={styles.aiAutomationPhase}>
              {resolveAutomationPhaseLabel(state.phase, t)}
            </span>
          </div>
          <span className={styles.aiAutomationPath}>
            {state.path ?? t('workbench.aiAutomationWorkspace')}
          </span>
          <div className={styles.aiAutomationProgressTrack} aria-hidden="true">
            <span
              className={styles.aiAutomationProgressBar}
              style={{ width: `${progress}%` }}
            />
          </div>
          <span className={styles.aiAutomationReadOnly}>
            {t('workbench.aiAutomationReadOnly')}
          </span>
        </div>
        <Button
          data-workbench-automation-exit="true"
          variant="outline"
          size="sm"
          className={styles.aiAutomationExit}
          onClick={onExit}
        >
          <XIcon size={13} weight="bold" />
          {t('workbench.aiAutomationExit')}
        </Button>
      </div>
      {state.phase === 'typing' && (
        <div className={styles.aiAutomationTypingSignal} aria-hidden="true">
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
      )}
    </div>
  )
}
