import React, { memo } from 'react'
import {
  CheckCircleIcon,
  CircleIcon,
  ListChecksIcon,
  WarningCircleIcon,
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

function getStatusLabel(status: string, t: ReturnType<typeof useI18n>['t']): string {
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
    step.objective.replaceAll(/\s+/g, ' ').trim() === step.title.replaceAll(/\s+/g, ' ').trim()
  )
}

function isWorkspaceTargetObjective(objective: string | null): boolean {
  const normalized = objective?.replaceAll(/\s+/g, ' ').trim().toLowerCase()

  if (!normalized) {
    return false
  }

  return (
    /^(写入|保存|输出|生成到).*(session|会话).*(工区|工作区)$/.test(normalized) ||
    /^(write|save|output|export).*\b(session workspace|session work area)\b/.test(normalized)
  )
}

function getVisibleStepObjective(step: PlanStepPreview): string | null {
  if (isDuplicateStepObjective(step) || isWorkspaceTargetObjective(step.objective)) {
    return null
  }

  return step.objective
}

function getVisiblePlanDetail(detail: string | null): string | null {
  return isWorkspaceTargetObjective(detail) ? null : detail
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
  const visibleExplanation = getVisiblePlanDetail(explanation)

  if (!currentStep) {
    return visibleExplanation ? (
      <p className={styles.currentDetail} title={visibleExplanation}>
        {visibleExplanation}
      </p>
    ) : null
  }

  const detail = getVisibleStepObjective(currentStep) ?? visibleExplanation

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
        const objective = getVisibleStepObjective(step)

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
    const hasError = !!block.error
    const currentStep = hasError ? null : getCurrentPlanStep(steps)

    return (
      <ToolDisclosureCard
        className={cx('root', tone, compact && 'compactRoot')}
        statusTone={tone}
        defaultOpen={false}
        open={hasError ? false : undefined}
        disabled={hasError}
        showCaret={!hasError}
        contentMaxHeight={compact ? 360 : undefined}
        leadingIcon={<ListChecksIcon size={12} className={styles.toolIcon} />}
        title={displayName}
        meta={
          currentStep ? (
            <span className={styles.currentHeaderSummary} title={currentStep.title}>
              {currentStep.title}
            </span>
          ) : undefined
        }
        subtitle={
          hasError ? (
            <p className={styles.errorText} title={block.error}>
              {block.error}
            </p>
          ) : (
            <PlanToolSubtitle currentStep={currentStep} explanation={explanation} />
          )
        }
      >
        {!hasError && (
          <div className={styles.body}>
            <PlanStepsPreview steps={steps} compact={compact} />
          </div>
        )}
      </ToolDisclosureCard>
    )
  }
)

PlanToolRender.displayName = 'PlanToolRender'

ToolRenderRegistry.register('update_plan', PlanToolRender)

export { PlanToolRender }
