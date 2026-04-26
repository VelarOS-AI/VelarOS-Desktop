import React from 'react'
import {
  CheckCircleIcon,
  CircleIcon,
  ListChecksIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import type {
  AppLocale,
  ExecutionEventRecord,
  ExecutionPlanView,
  ExecutionPlanViewStep,
  StreamExecutionGraphPayload,
} from '@shared/types'
import type { ChatRuntimeState } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ChatWindow.module.css'

interface ChatExecutionStatusStripProps {
  runtime: ChatRuntimeState
  executionGraph?: StreamExecutionGraphPayload | null
}

type ExecutionStripTone = 'neutral' | 'running' | 'success' | 'warning' | 'error'

const cx = StyleUtils.bindCx(styles)

function toneClass(prefix: string, tone: ExecutionStripTone): string {
  return `${prefix}${tone[0].toUpperCase()}${tone.slice(1)}`
}

function getPlanTone(planView: ExecutionPlanView, runtime: ChatRuntimeState): ExecutionStripTone {
  if (planView.summary.failed || runtime.status === 'failed') {
    return 'error'
  }

  if (
    runtime.status === 'aborted' ||
    runtime.status === 'max-steps' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'
  ) {
    return 'warning'
  }

  if (planView.summary.running || planView.summary.delegated || runtime.status === 'running') {
    return 'running'
  }

  if (planView.summary.completed + planView.summary.skipped === planView.summary.total) {
    return 'success'
  }

  return 'neutral'
}

function getStepTone(step: ExecutionPlanViewStep): ExecutionStripTone {
  switch (step.status) {
    case 'completed':
      return 'success'
    case 'running':
    case 'delegated':
      return 'running'
    case 'failed':
      return 'error'
    case 'skipped':
      return 'warning'
    case 'pending':
    default:
      return 'neutral'
  }
}

function getStatusLabel(status: ExecutionPlanViewStep['status'], locale: AppLocale): string {
  const labels = {
    'zh-CN': {
      pending: '待执行',
      delegated: '已委派',
      running: '执行中',
      completed: '已完成',
      failed: '失败',
      skipped: '已跳过',
    },
    'en-US': {
      pending: 'Pending',
      delegated: 'Delegated',
      running: 'Running',
      completed: 'Completed',
      failed: 'Failed',
      skipped: 'Skipped',
    },
  } satisfies Record<AppLocale, Record<ExecutionPlanViewStep['status'], string>>

  return labels[locale][status]
}

function getEventLabel(event: ExecutionEventRecord | null, locale: AppLocale): string | null {
  if (!event) {
    return null
  }

  if (locale === 'en-US') {
    return event.message
  }

  return event.message
}

function ExecutionToneIcon({ tone }: { tone: ExecutionStripTone }): React.ReactElement {
  if (tone === 'success') {
    return <CheckCircleIcon size={16} weight="fill" />
  }

  if (tone === 'error') {
    return <XCircleIcon size={16} weight="fill" />
  }

  if (tone === 'warning') {
    return <WarningCircleIcon size={16} weight="fill" />
  }

  if (tone === 'running') {
    return <SpinnerGapIcon size={16} className={styles.executionStripSpin} weight="bold" />
  }

  return <ListChecksIcon size={16} weight="bold" />
}

function StepIcon({ step }: { step: ExecutionPlanViewStep }): React.ReactElement {
  if (step.status === 'completed') {
    return <CheckCircleIcon size={12} weight="fill" />
  }

  if (step.status === 'failed') {
    return <XCircleIcon size={12} weight="fill" />
  }

  if (step.status === 'running' || step.status === 'delegated') {
    return <SpinnerGapIcon size={12} className={styles.executionStripSpin} weight="bold" />
  }

  return <CircleIcon size={12} weight="bold" />
}

export function ChatExecutionStatusStrip({
  runtime,
  executionGraph,
}: ChatExecutionStatusStripProps): React.ReactElement | null {
  const { t, locale } = useI18n()
  const planView = executionGraph?.planView ?? null

  if (!planView || !planView.steps.length) {
    return null
  }

  const tone = getPlanTone(planView, runtime)
  const activeStep =
    planView.steps.find((step) => step.id === planView.activeStepId)
    ?? planView.steps.find((step) => step.active)
    ?? planView.steps.find((step) => step.status === 'running' || step.status === 'delegated')
    ?? planView.steps.find((step) => step.status === 'pending')
    ?? null
  const latestEvent = executionGraph?.events.at(-1) ?? null
  const completedCount = planView.summary.completed + planView.summary.skipped
  const progressPercent = planView.summary.total
    ? Math.round((completedCount / planView.summary.total) * 100)
    : 0
  const visibleSteps = planView.steps.slice(0, 6)
  const hiddenStepCount = Math.max(planView.steps.length - visibleSteps.length, 0)

  return (
    <section className={cx('executionStrip', toneClass('executionStrip', tone))}>
      <div className={styles.executionStripHead}>
        <div className={styles.executionStripIcon}>
          <ExecutionToneIcon tone={tone} />
        </div>
        <div className={styles.executionStripMain}>
          <div className={styles.executionStripTitleRow}>
            <p className={styles.executionStripTitle}>{t('chat.executionPlanTitle')}</p>
            <span className={styles.executionStripProgressText}>
              {t('chat.executionPlanProgress', {
                completed: completedCount,
                total: planView.summary.total,
              })}
            </span>
          </div>
          <div className={styles.executionStripProgressTrack} aria-hidden>
            <span
              className={styles.executionStripProgressFill}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className={styles.executionStripDetailRow}>
            {activeStep ? (
              <span className={styles.executionStripDetail}>
                {getStatusLabel(activeStep.status, locale)} · {activeStep.title}
              </span>
            ) : (
              <span className={styles.executionStripDetail}>{planView.taskTitle}</span>
            )}
            {latestEvent ? (
              <span className={styles.executionStripEvent}>{getEventLabel(latestEvent, locale)}</span>
            ) : null}
          </div>
        </div>
      </div>

      <div className={styles.executionStepRow}>
        {visibleSteps.map((step, index) => {
          const stepTone = getStepTone(step)
          return (
            <span
              key={step.id}
              className={cx(
                'executionStepChip',
                toneClass('executionStepChip', stepTone),
                step.active && 'executionStepChipActive'
              )}
              title={step.objective}
            >
              <StepIcon step={step} />
              <span className={styles.executionStepIndex}>{index + 1}</span>
              <span className={styles.executionStepTitle}>{step.title}</span>
            </span>
          )
        })}
        {hiddenStepCount > 0 ? (
          <span className={styles.executionStepMore}>
            {t('chat.executionPlanMore', { count: hiddenStepCount })}
          </span>
        ) : null}
      </div>
    </section>
  )
}
