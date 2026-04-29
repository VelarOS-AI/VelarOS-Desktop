import React, { memo } from 'react'
import {
  CheckCircleIcon,
  CircleIcon,
  WarningCircleIcon,
  WrenchIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import type { ToolCallBlock } from '@shared/types'
import { ToolDisclosureCard } from '@/components/ui'
import { useI18n } from '@/i18n'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style.utils'
import { getToolDisplayName } from '@/utils/toolCallSummary.utils'
import styles from '@/styles/PlanToolRender.module.css'

type PlanToolTone = 'running' | 'success' | 'error'
type PlanStepTone = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

interface PlanStepPreview {
  id: string | null
  title: string
  objective: string | null
  status: string
}

const cx = StyleUtils.bindCx(styles)

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key]).trim()
  return value.isBlank ? null : value
}

function readBoolean(record: Record<string, unknown> | null, key: string): boolean | null {
  return record && typeof record[key] === 'boolean' ? Boolean(record[key]) : null
}

function readPlanSteps(value: unknown): PlanStepPreview[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.flatMap((item): PlanStepPreview[] => {
    const record = asRecord(item)
    const title = readString(record, 'title') ?? readString(record, 'step')

    if (!title) {
      return []
    }

    return [
      {
        id: readString(record, 'id'),
        title,
        objective: readString(record, 'objective'),
        status: readString(record, 'status') ?? 'pending',
      },
    ]
  })
}

function getPlanSteps(block: ToolCallBlock): PlanStepPreview[] {
  const resultRecord = asRecord(block.result)
  const resultSteps = readPlanSteps(resultRecord?.plan)

  return resultSteps.length ? resultSteps : readPlanSteps(block.args.plan)
}

function getPlanExplanation(block: ToolCallBlock): string | null {
  const resultRecord = asRecord(block.result)
  return readString(resultRecord, 'explanation') ?? readString(block.args, 'explanation')
}

function getToolTone(block: ToolCallBlock): PlanToolTone {
  if (block.isRunning) {
    return 'running'
  }

  return block.error ? 'error' : 'success'
}

function getStepTone(status: string): PlanStepTone {
  switch (status) {
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'skipped':
      return 'skipped'
    case 'delegated':
    case 'running':
    case 'in_progress':
      return 'running'
    case 'pending':
    default:
      return 'pending'
  }
}

function getStatusLabel(
  status: string,
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (status) {
    case 'completed':
      return t('debug.planStatusLabels.completed')
    case 'failed':
      return t('debug.planStatusLabels.failed')
    case 'skipped':
      return t('debug.planStatusLabels.skipped')
    case 'delegated':
      return t('debug.planStatusLabels.delegated')
    case 'running':
    case 'in_progress':
      return t('debug.planStatusLabels.running')
    case 'pending':
      return t('debug.planStatusLabels.pending')
    default:
      return status
  }
}

function getStepIcon(tone: PlanStepTone): React.ReactElement {
  if (tone === 'completed') {
    return <CheckCircleIcon size={14} weight="fill" />
  }

  if (tone === 'failed') {
    return <XCircleIcon size={14} weight="fill" />
  }

  if (tone === 'running') {
    return <span className={styles.runningStatusDot} aria-hidden="true" />
  }

  if (tone === 'skipped') {
    return <WarningCircleIcon size={14} weight="fill" />
  }

  return <CircleIcon size={14} weight="bold" />
}

function isDuplicateStepObjective(step: PlanStepPreview): boolean {
  return (
    !!step.objective &&
    step.objective.replaceAll(/\s+/g, ' ').trim() ===
      step.title.replaceAll(/\s+/g, ' ').trim()
  )
}

function getToolStatusIcon(block: ToolCallBlock): React.ReactElement {
  if (block.isRunning) {
    return <span className={styles.runningStatusDot} aria-hidden="true" />
  }

  return block.error ? (
    <WarningCircleIcon size={13} weight="fill" />
  ) : (
    <CheckCircleIcon size={13} weight="fill" />
  )
}

function isPlanFullyDone(steps: PlanStepPreview[]): boolean {
  return (
    steps.length > 0 &&
    steps.every((step) => {
      const tone = getStepTone(step.status)
      return tone === 'completed' || tone === 'skipped'
    })
  )
}

function isInitialPlanUpdate(block: ToolCallBlock, planUpdateIndex?: number): boolean {
  if (planUpdateIndex === 0) {
    return true
  }

  return readBoolean(asRecord(block.result), 'isInitialPlan') === true
}

function shouldDefaultOpenPlanTool(
  block: ToolCallBlock,
  steps: PlanStepPreview[],
  planUpdateIndex?: number
): boolean {
  return isInitialPlanUpdate(block, planUpdateIndex) || isPlanFullyDone(steps)
}

function getCurrentPlanStep(steps: PlanStepPreview[]): PlanStepPreview | null {
  return (
    steps.find((step) => getStepTone(step.status) === 'running') ??
    steps.find((step) => getStepTone(step.status) === 'pending') ??
    null
  )
}

function PlanToolSubtitle({
  currentStep,
  explanation,
}: {
  currentStep: PlanStepPreview | null
  explanation: string | null
}): React.ReactElement | null {
  if (!currentStep) {
    return explanation ? (
      <p className={styles.currentDetail} title={explanation}>
        {explanation}
      </p>
    ) : null
  }

  const detail = isDuplicateStepObjective(currentStep)
    ? explanation
    : (currentStep.objective ?? explanation)

  return detail ? (
    <p className={styles.currentDetail} title={detail}>
      {detail}
    </p>
  ) : null
}

function PlanStepsPreview({
  steps,
  compact = false,
}: {
  steps: PlanStepPreview[]
  compact?: boolean
}): React.ReactElement | null {
  const { t } = useI18n()

  if (!steps.length) {
    return <p className={styles.empty}>{t('toolSummary.planNoSteps')}</p>
  }

  return (
    <ol className={cx('planList', compact && 'planListCompact')}>
      {steps.map((step, index) => {
        const tone = getStepTone(step.status)
        const objective = isDuplicateStepObjective(step) ? null : step.objective

        return (
          <li
            key={step.id ?? `${index}:${step.title}`}
            className={cx(
              'planStep',
              `planStep${tone[0].toUpperCase()}${tone.slice(1)}` as keyof typeof styles
            )}
          >
            <span className={styles.stepIcon} aria-hidden="true">
              {getStepIcon(tone)}
            </span>
            <div className={styles.stepBody}>
              <div className={styles.stepHeader}>
                <p className={styles.stepTitle}>{step.title}</p>
                <span className={styles.stepStatus}>{getStatusLabel(step.status, t)}</span>
              </div>
              {objective ? <p className={styles.stepObjective}>{objective}</p> : null}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

const PlanToolRender = memo(
  ({
    block,
    compact = false,
    planUpdateIndex,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
    planUpdateIndex?: number
  }): React.ReactElement => {
    const { locale } = useI18n()
    const steps = getPlanSteps(block)
    const explanation = getPlanExplanation(block)
    const tone = getToolTone(block)
    const displayName = getToolDisplayName(block.toolName, locale)
    const defaultOpen = shouldDefaultOpenPlanTool(block, steps, planUpdateIndex)
    const currentStep = defaultOpen ? null : getCurrentPlanStep(steps)

    return (
      <ToolDisclosureCard
        className={cx('root', tone, compact && 'compactRoot')}
        statusTone={tone}
        defaultOpen={defaultOpen}
        contentMaxHeight={compact ? 360 : undefined}
        statusIcon={getToolStatusIcon(block)}
        leadingIcon={<WrenchIcon size={12} className={styles.toolIcon} />}
        title={displayName}
        meta={
          currentStep ? (
            <span className={styles.currentHeaderSummary} title={currentStep.title}>
              {currentStep.title}
            </span>
          ) : undefined
        }
        subtitle={
          <PlanToolSubtitle
            currentStep={currentStep}
            explanation={explanation}
          />
        }
      >
        <div className={styles.body}>
          <PlanStepsPreview steps={steps} compact={compact} />
          {block.error ? <p className={styles.errorText}>{block.error}</p> : null}
        </div>
      </ToolDisclosureCard>
    )
  }
)

PlanToolRender.displayName = 'PlanToolRender'

ToolRenderRegistry.register('update_plan', PlanToolRender)

export { PlanToolRender }
