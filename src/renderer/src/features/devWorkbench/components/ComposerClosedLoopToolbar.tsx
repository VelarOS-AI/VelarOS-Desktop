import { type ReactElement } from 'react'
import { PlayIcon, SpinnerGapIcon, StopCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton } from '@velaros/ui-foundation'

import styles from '@/styles/features/devWorkbench/DevWorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface ComposerClosedLoopToolbarProps {
  closedLoopActionLabel: string
  closedLoopActionIsSending: boolean
  closedLoopActionCanStop: boolean
  canRunClosedLoopAction: boolean
  onClosedLoopPrimaryClick: () => void | Promise<void>
}

/** 开发台 Composer 的发送替身：发送 / 停止。 */
export function ComposerClosedLoopToolbar({
  closedLoopActionLabel,
  closedLoopActionIsSending,
  closedLoopActionCanStop,
  canRunClosedLoopAction,
  onClosedLoopPrimaryClick,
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
    </div>
  )
}
