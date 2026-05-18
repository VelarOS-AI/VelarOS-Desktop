import { type ReactElement } from 'react'
import {
  ArrowClockwiseIcon,
  CheckCircleIcon,
  ClipboardTextIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { Button, Text } from '@velaros/ui-foundation'

import type { SelfIterationExternalTaskDecision } from '@/features/devConsole/selfIteration/selfIterationExternalTaskDecision'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

interface ExternalTaskDecisionCardProps {
  decision: SelfIterationExternalTaskDecision
  title: string
  actionLabel: string
  summaryLabel: string
  repairButtonLabel: string
  executeRepairButtonLabel: string
  isExecutingRepair: boolean
  executeRepairDisabled: boolean
  onUseRepairRequest: () => void
  onExecuteRepairRequest: () => void
}

function toneForDecision(decision: SelfIterationExternalTaskDecision): string {
  switch (decision.recommendedAction) {
    case 'stop-passed':
      return 'success'
    case 'repair':
    case 'inspect-blocker':
      return 'warning'
    case 'provide-input':
      return 'active'
    default:
      return 'default'
  }
}

function iconForDecision(decision: SelfIterationExternalTaskDecision): ReactElement {
  switch (decision.recommendedAction) {
    case 'stop-passed':
      return <CheckCircleIcon size={18} weight="fill" />
    case 'repair':
      return <ArrowClockwiseIcon size={18} weight="fill" />
    case 'inspect-blocker':
      return <WarningCircleIcon size={18} weight="fill" />
    default:
      return <ClipboardTextIcon size={18} weight="fill" />
  }
}

export function ExternalTaskDecisionCard({
  decision,
  title,
  actionLabel,
  summaryLabel,
  repairButtonLabel,
  executeRepairButtonLabel,
  isExecutingRepair,
  executeRepairDisabled,
  onUseRepairRequest,
  onExecuteRepairRequest,
}: ExternalTaskDecisionCardProps): ReactElement {
  const tone = toneForDecision(decision)

  return (
    <section className={styles.targetRuntimeStreamCard} aria-label={title}>
      <div className={styles.targetRuntimeInfo}>
        <span
          className={cx(
            'targetRuntimeStatusIcon',
            tone === 'active' && 'targetRuntimeStatusIconActive',
            tone === 'success' && 'targetRuntimeStatusIconSuccess',
            tone === 'warning' && 'targetRuntimeStatusIconWarning'
          )}
          title={actionLabel}
          aria-label={actionLabel}
        >
          {iconForDecision(decision)}
        </span>
        <div className={styles.targetRuntimeCopy}>
          <div className={styles.targetRuntimeTitle}>{title}</div>
          <div className={styles.targetRuntimeMeta}>
            <Text>{decision.taskId}</Text>
            <Text>
              {actionLabel}: {decision.recommendedAction}
            </Text>
            <Text>
              {decision.outcome} / {decision.primaryCategory}
            </Text>
            <Text title={decision.summary}>
              {summaryLabel}: {decision.summary.truncate(96)}
            </Text>
          </div>
        </div>
      </div>
      {decision.repairRequest ? (
        <div className={styles.externalTaskDecisionActions}>
          <Button variant="outline" size="sm" onClick={onUseRepairRequest}>
            <ClipboardTextIcon size={14} />
            {repairButtonLabel}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={executeRepairDisabled || isExecutingRepair}
            onClick={onExecuteRepairRequest}
          >
            {isExecutingRepair ? (
              <SpinnerGapIcon size={14} className={styles.spinIcon} />
            ) : (
              <ArrowClockwiseIcon size={14} />
            )}
            {executeRepairButtonLabel}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
