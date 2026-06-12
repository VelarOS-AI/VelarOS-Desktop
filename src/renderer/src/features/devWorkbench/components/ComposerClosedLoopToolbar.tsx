import { type ReactElement } from 'react'
import { PlayIcon, SpinnerGapIcon, StopCircleIcon } from '@phosphor-icons/react'

import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import { resolveClosedLoopToolbarState } from '@utils/devWorkbench/composerClosedLoopToolbar.utils'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/features/devWorkbench/DevWorkbenchPage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface ComposerClosedLoopToolbarProps {
  closedLoopActionLabel: string
  closedLoopActionIsSending: boolean
  closedLoopActionCanStop: boolean
  closedLoopActionStopPending?: boolean
  canRunClosedLoopAction: boolean
  onClosedLoopPrimaryClick: () => void | Promise<void>
}

/** 开发台 Composer 的发送替身：发送 / 停止。 */
export function ComposerClosedLoopToolbar({
  closedLoopActionLabel,
  closedLoopActionIsSending,
  closedLoopActionCanStop,
  closedLoopActionStopPending = false,
  canRunClosedLoopAction,
  onClosedLoopPrimaryClick,
}: ComposerClosedLoopToolbarProps): ReactElement {
  const state = resolveClosedLoopToolbarState({
    canRunClosedLoopAction,
    closedLoopActionCanStop,
    closedLoopActionIsSending,
    closedLoopActionStopPending,
  })

  return (
    <div className={styles.loopRoundsControl}>
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={cx(
          'closedLoopPassAction',
          state.showSpinner && 'closedLoopPassActionSending',
          state.tone === 'stop' && 'closedLoopPassActionStop',
          state.tone === 'ready' && 'closedLoopPassActionReady'
        )}
        label={closedLoopActionLabel}
        title={closedLoopActionLabel}
        disabled={state.disabled}
        onClick={() => {
          void onClosedLoopPrimaryClick()
        }}
      >
        {state.showSpinner ? (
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
