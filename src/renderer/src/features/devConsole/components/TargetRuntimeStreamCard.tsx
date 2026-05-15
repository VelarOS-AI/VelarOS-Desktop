import { type ReactElement } from 'react'
import {
  PlayIcon,
  ShieldCheckIcon,
  SpinnerGapIcon,
  StopCircleIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import { Button, Text } from '@velaros/ui-foundation'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

export type TargetRuntimeStreamCardTone =
  | 'error'
  | 'success'
  | 'active'
  | 'warning'
  | 'default'

export interface TargetRuntimeStreamCardProps {
  title: string
  statusTone: TargetRuntimeStreamCardTone
  statusLabel: string
  targetProcessStatus: string | undefined
  watchdogMeta: string
  branchMeta: string
  pidMeta: string
  location: string
  lastTraceLabel: string
  problem: string | null
  stopDisabled: boolean
  stopPending: boolean
  stopLabelStopping: string
  stopLabel: string
  onStop: () => void
}

export function TargetRuntimeStreamCard({
  title,
  statusTone,
  statusLabel,
  targetProcessStatus,
  watchdogMeta,
  branchMeta,
  pidMeta,
  location,
  lastTraceLabel,
  problem,
  stopDisabled,
  stopPending,
  stopLabelStopping,
  stopLabel,
  onStop,
}: TargetRuntimeStreamCardProps): ReactElement {
  return (
    <section className={styles.targetRuntimeStreamCard} aria-label={title}>
      <div className={styles.targetRuntimeInfo}>
        <span
          className={cx(
            'targetRuntimeStatusIcon',
            statusTone === 'error' && 'targetRuntimeStatusIconError',
            statusTone === 'success' && 'targetRuntimeStatusIconSuccess',
            statusTone === 'active' && 'targetRuntimeStatusIconActive',
            statusTone === 'warning' && 'targetRuntimeStatusIconWarning'
          )}
          title={statusLabel}
          aria-label={statusLabel}
        >
          {statusTone === 'error' ? (
            <WarningCircleIcon size={18} weight="fill" />
          ) : targetProcessStatus === 'running' ? (
            <ShieldCheckIcon size={18} weight="fill" />
          ) : targetProcessStatus === 'starting' ? (
            <PlayIcon size={18} weight="fill" />
          ) : (
            <StopCircleIcon size={18} weight="fill" />
          )}
        </span>
        <div className={styles.targetRuntimeCopy}>
          <div className={styles.targetRuntimeTitle}>{title}</div>
          <div className={styles.targetRuntimeMeta}>
            <Text>{watchdogMeta}</Text>
            <Text>{branchMeta}</Text>
            <Text>{pidMeta}</Text>
            <Text className={styles.targetRuntimeLocation} title={location}>
              {location}
            </Text>
            {problem ? (
              <Text title={problem}>
                {lastTraceLabel}: {problem.truncate(80)}
              </Text>
            ) : null}
          </div>
        </div>
      </div>
      <Button variant="outline" size="sm" disabled={stopDisabled} onClick={onStop}>
        {stopPending ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <StopCircleIcon size={14} />
        )}
        {stopPending ? stopLabelStopping : stopLabel}
      </Button>
    </section>
  )
}
