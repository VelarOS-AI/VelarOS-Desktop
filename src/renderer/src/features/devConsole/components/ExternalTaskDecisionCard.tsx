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
  labels: ExternalTaskDecisionCardLabels
  repairButtonLabel: string
  executeRepairButtonLabel: string
  isExecutingRepair: boolean
  executeRepairDisabled: boolean
  onUseRepairRequest: () => void
  onExecuteRepairRequest: () => void
}

interface ExternalTaskDecisionCardLabels {
  action: string
  summary: string
  request: string
  quality: string
  runner: string
  events: string
  nextActions: string
  signals: string
  none: string
  mode: string
  policy: string
  run: string
  qualityRun: string
  qualityFresh: string
  runJson: string
  summaryPath: string
  htmlPath: string
  eventCount: string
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

function formatMaybe(value: Nullable<string | number | boolean>, fallback: string): string {
  if (isNull(value)) return fallback
  if (isBoolean(value)) return value ? 'yes' : 'no'
  return String(value)
}

function renderPath(label: string, path: Nullable<string>): Nullable<ReactElement> {
  if (!path) return null
  return (
    <Text className={styles.externalTaskDecisionPath} title={path}>
      {label}: {path}
    </Text>
  )
}

export function ExternalTaskDecisionCard({
  decision,
  title,
  labels,
  repairButtonLabel,
  executeRepairButtonLabel,
  isExecutingRepair,
  executeRepairDisabled,
  onUseRepairRequest,
  onExecuteRepairRequest,
}: ExternalTaskDecisionCardProps): ReactElement {
  const tone = toneForDecision(decision)
  const qualityEvidence = decision.qualityEvidence
  const request = decision.request
  const hasNextActions = !decision.nextActions.isEmpty
  const hasSignals = !decision.signals.isEmpty
  const hasRecentEvents = !decision.recentEvents.isEmpty

  return (
    <section
      className={cx('targetRuntimeStreamCard', 'externalTaskDecisionCard')}
      aria-label={title}
    >
      <div className={styles.externalTaskDecisionHeader}>
        <div className={styles.targetRuntimeInfo}>
          <span
            className={cx(
              'targetRuntimeStatusIcon',
              tone === 'active' && 'targetRuntimeStatusIconActive',
              tone === 'success' && 'targetRuntimeStatusIconSuccess',
              tone === 'warning' && 'targetRuntimeStatusIconWarning'
            )}
            title={labels.action}
            aria-label={labels.action}
          >
            {iconForDecision(decision)}
          </span>
          <div className={styles.targetRuntimeCopy}>
            <div className={styles.targetRuntimeTitle}>{title}</div>
            <div className={styles.targetRuntimeMeta}>
              <Text>{decision.taskId}</Text>
              <Text>
                {labels.action}: {decision.recommendedAction}
              </Text>
              <Text>
                {decision.outcome} / {decision.primaryCategory}
              </Text>
              <Text>
                {labels.run}: {formatMaybe(decision.runId, labels.none)}
              </Text>
              <Text title={decision.summary}>
                {labels.summary}: {decision.summary.truncate(96)}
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
      </div>
      <div className={styles.externalTaskDecisionDetails}>
        <div className={styles.externalTaskDecisionSection}>
          <Text className={styles.externalTaskDecisionSectionTitle}>{labels.request}</Text>
          <Text>
            {labels.mode}: {formatMaybe(toNullable(request?.mode), labels.none)}
          </Text>
          <Text>
            {labels.policy}: {formatMaybe(toNullable(request?.qualityPolicy), labels.none)}
          </Text>
        </div>
        <div className={styles.externalTaskDecisionSection}>
          <Text className={styles.externalTaskDecisionSectionTitle}>{labels.runner}</Text>
          <Text>
            {labels.runner}: {formatMaybe(decision.runnerStatus, labels.none)}
          </Text>
          <Text>
            {labels.eventCount}: {decision.recentEvents.length}
          </Text>
        </div>
        <div className={styles.externalTaskDecisionSection}>
          <Text className={styles.externalTaskDecisionSectionTitle}>{labels.quality}</Text>
          <Text>
            {labels.quality}: {formatMaybe(toNullable(qualityEvidence?.status), labels.none)}
          </Text>
          <Text>
            {labels.qualityRun}: {formatMaybe(toNullable(qualityEvidence?.qualityRunId), labels.none)}
          </Text>
          <Text>
            {labels.qualityFresh}: {formatMaybe(toNullable(qualityEvidence?.isFreshForRunner), labels.none)}
          </Text>
          {renderPath(labels.runJson, toNullable(qualityEvidence?.runJsonPath))}
          {renderPath(labels.summaryPath, toNullable(qualityEvidence?.summaryPath))}
          {renderPath(labels.htmlPath, toNullable(qualityEvidence?.htmlPath))}
        </div>
      </div>
      <div className={styles.externalTaskDecisionEvidence}>
        <div className={styles.externalTaskDecisionEvidenceColumn}>
          <Text className={styles.externalTaskDecisionSectionTitle}>{labels.nextActions}</Text>
          {hasNextActions ? (
            decision.nextActions.slice(0, 3).map((action) => (
              <Text key={action} title={action}>
                {action.truncate(120)}
              </Text>
            ))
          ) : (
            <Text>{labels.none}</Text>
          )}
        </div>
        <div className={styles.externalTaskDecisionEvidenceColumn}>
          <Text className={styles.externalTaskDecisionSectionTitle}>{labels.signals}</Text>
          {hasSignals ? (
            decision.signals.slice(0, 3).map((signal) => (
              <Text key={signal} title={signal}>
                {signal.truncate(120)}
              </Text>
            ))
          ) : (
            <Text>{labels.none}</Text>
          )}
        </div>
        <div className={styles.externalTaskDecisionEvidenceColumn}>
          <Text className={styles.externalTaskDecisionSectionTitle}>{labels.events}</Text>
          {hasRecentEvents ? (
            decision.recentEvents.map((event) => (
              <Text key={event.id} title={event.summary ?? event.title}>
                {event.kind}: {event.title.truncate(80)}
              </Text>
            ))
          ) : (
            <Text>{labels.none}</Text>
          )}
        </div>
      </div>
    </section>
  )
}
