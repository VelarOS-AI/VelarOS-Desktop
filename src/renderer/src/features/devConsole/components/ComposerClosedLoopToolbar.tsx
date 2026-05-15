import { type ReactElement } from 'react'
import { PlayIcon, SpinnerGapIcon, StopCircleIcon, TerminalWindowIcon } from '@phosphor-icons/react'

import { IconButton, Inline, Input } from '@velaros/ui-foundation'

import { StyleUtils } from '@utils/style/style.utils'
import { normalizeSelfIterationLoopMaxRounds } from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

export interface ComposerClosedLoopToolbarProps {
  backgroundConsoleAriaLabel: string
  supervisorLoopBudgetAriaLabel: string
  supervisorLoopBudgetTitle: string
  backgroundConsoleActive: boolean
  onToggleBackgroundConsole: () => void
  closedLoopActionLabel: string
  closedLoopActionIsSending: boolean
  closedLoopActionCanStop: boolean
  canRunClosedLoopAction: boolean
  loopMaxRounds: number
  loopBudgetDisabled: boolean
  onClosedLoopPrimaryClick: () => void | Promise<void>
  onLoopMaxRoundsChange: (next: number) => void
}

/** Closed-loop / supervisor controls shown to the right of the dev console composer. */
export function ComposerClosedLoopToolbar({
  backgroundConsoleAriaLabel,
  supervisorLoopBudgetAriaLabel,
  supervisorLoopBudgetTitle,
  backgroundConsoleActive,
  onToggleBackgroundConsole,
  closedLoopActionLabel,
  closedLoopActionIsSending,
  closedLoopActionCanStop,
  canRunClosedLoopAction,
  loopMaxRounds,
  loopBudgetDisabled,
  onClosedLoopPrimaryClick,
  onLoopMaxRoundsChange,
}: ComposerClosedLoopToolbarProps): ReactElement {
  return (
    <Inline className={styles.composerDevControls} gap="xs">
      <IconButton
        variant={backgroundConsoleActive ? 'secondary' : 'outline'}
        size="icon-sm"
        label={backgroundConsoleAriaLabel}
        onClick={onToggleBackgroundConsole}
      >
        <TerminalWindowIcon size={14} />
      </IconButton>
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
          disabled={
            closedLoopActionIsSending || (!closedLoopActionCanStop && !canRunClosedLoopAction)
          }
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
          aria-label={supervisorLoopBudgetAriaLabel}
          title={supervisorLoopBudgetTitle}
          type="number"
          variant="ghost"
          size="sm"
          min={1}
          max={8}
          step={1}
          value={loopMaxRounds}
          disabled={loopBudgetDisabled}
          onChange={(event) => {
            onLoopMaxRoundsChange(normalizeSelfIterationLoopMaxRounds(event.currentTarget.value))
          }}
        />
      </div>
    </Inline>
  )
}
