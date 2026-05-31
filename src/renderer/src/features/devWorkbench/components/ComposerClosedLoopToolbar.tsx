import { type ReactElement } from 'react'
import { PlayIcon, SpinnerGapIcon, StopCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Input } from '@velaros/ui-foundation'

import { normalizeTeamStepCount } from '@shared/constants/steps'

import styles from '@/styles/features/devWorkbench/DevWorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface ComposerClosedLoopToolbarProps {
  maxStepsAriaLabel: string
  maxStepsTitle: string
  closedLoopActionLabel: string
  closedLoopActionIsSending: boolean
  closedLoopActionCanStop: boolean
  canRunClosedLoopAction: boolean
  maxSteps: number
  maxStepsDisabled: boolean
  onClosedLoopPrimaryClick: () => void | Promise<void>
  onMaxStepsChange: (next: number) => void
}

/** 开发台 Composer 的发送替身：发送 / 停止和本次 MaxStep。 */
export function ComposerClosedLoopToolbar({
  maxStepsAriaLabel,
  maxStepsTitle,
  closedLoopActionLabel,
  closedLoopActionIsSending,
  closedLoopActionCanStop,
  canRunClosedLoopAction,
  maxSteps,
  maxStepsDisabled,
  onClosedLoopPrimaryClick,
  onMaxStepsChange,
}: ComposerClosedLoopToolbarProps): ReactElement {
  return (
    <div className={styles.loopRoundsControl}>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={cx(
          'closedLoopPassAction',
          closedLoopActionIsSending && 'closedLoopPassActionSending',
          closedLoopActionCanStop && !closedLoopActionIsSending && 'closedLoopPassActionStop',
          !closedLoopActionCanStop && canRunClosedLoopAction && 'closedLoopPassActionReady'
        )}
        label={closedLoopActionLabel}
        title={closedLoopActionLabel}
        disabled={closedLoopActionIsSending || (!closedLoopActionCanStop && !canRunClosedLoopAction)}
        onClick={() => {
          void onClosedLoopPrimaryClick()
        }}
      >
        {closedLoopActionIsSending ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : closedLoopActionCanStop ? (
          <StopCircleIcon size={14} />
        ) : (
          <PlayIcon size={14} />
        )}
      </IconButton>
      <Input
        aria-label={maxStepsAriaLabel}
        title={maxStepsTitle}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        variant="ghost"
        size="sm"
        className={styles.loopRoundsInput}
        value={maxSteps}
        disabled={maxStepsDisabled}
        onChange={(event) => {
          onMaxStepsChange(normalizeTeamStepCount(+event.currentTarget.value, maxSteps))
        }}
      />
    </div>
  )
}
