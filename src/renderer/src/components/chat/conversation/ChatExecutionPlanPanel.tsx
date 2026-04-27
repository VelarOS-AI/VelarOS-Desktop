import React from 'react'
import {
  CheckCircleIcon,
  CircleIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import type {
  AppLocale,
  ExecutionPlanView,
  ExecutionPlanViewStep,
  ExecutionTaskStatus,
  StreamExecutionGraphPayload,
} from '@shared/types'
import type { ChatRuntimeState } from '@/hooks/chat'
import { useI18n } from '@/i18n'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/ChatExecutionPlanPanel.module.css'

interface ChatExecutionPlanPanelProps {
  runtime: ChatRuntimeState
  executionGraph?: StreamExecutionGraphPayload | null
}

type PlanStepTone = 'pending' | 'running' | 'completed' | 'failed' | 'skipped'

const cx = StyleUtils.bindCx(styles)

function toPlanStepStatus(status: ExecutionTaskStatus): ExecutionPlanViewStep['status'] {
  switch (status) {
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'aborted':
      return 'skipped'
    case 'running':
    case 'awaiting_confirmation':
    case 'awaiting_input':
      return 'running'
    case 'pending':
    default:
      return 'pending'
  }
}

function getDisplayStepStatus(step: ExecutionPlanViewStep): ExecutionPlanViewStep['status'] {
  return step.linkedTaskStatus ? toPlanStepStatus(step.linkedTaskStatus) : step.status
}

function getStepTone(step: ExecutionPlanViewStep): PlanStepTone {
  const status = getDisplayStepStatus(step)

  switch (status) {
    case 'completed':
      return 'completed'
    case 'running':
    case 'delegated':
      return 'running'
    case 'failed':
      return 'failed'
    case 'skipped':
      return 'skipped'
    case 'pending':
    default:
      return 'pending'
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

function getStepIcon(step: ExecutionPlanViewStep): React.ReactElement {
  const tone = getStepTone(step)

  if (tone === 'completed') {
    return <CheckCircleIcon size={16} weight="fill" />
  }

  if (tone === 'failed') {
    return <XCircleIcon size={16} weight="fill" />
  }

  if (tone === 'running') {
    return <SpinnerGapIcon size={16} className={styles.spin} weight="bold" />
  }

  if (tone === 'skipped') {
    return <WarningCircleIcon size={16} weight="fill" />
  }

  return <CircleIcon size={16} weight="bold" />
}

function getActiveStep(planView: ExecutionPlanView): ExecutionPlanViewStep | null {
  return (
    planView.steps.find((step) => step.id === planView.activeStepId) ??
    planView.steps.find((step) => step.active) ??
    planView.steps.find((step) => {
      const status = getDisplayStepStatus(step)
      return status === 'running' || status === 'delegated'
    }) ??
    planView.steps.find((step) => getDisplayStepStatus(step) === 'pending') ??
    null
  )
}

function getStepDetail(step: ExecutionPlanViewStep): string | null {
  if (step.linkedTaskTitle && step.linkedTaskTitle !== step.title) {
    return step.linkedTaskTitle
  }

  if (step.objective && step.objective !== step.title) {
    return step.objective
  }

  return null
}

function hasExplicitVisiblePlan(
  planView: ExecutionPlanView,
  executionGraph: StreamExecutionGraphPayload
): boolean {
  if (planView.steps.length < 2) {
    return false
  }

  return executionGraph.events.some(
    (event) => event.kind === 'plan-updated' && (!event.taskId || event.taskId === planView.taskId)
  )
}

function shouldShowPlanPanel(
  runtime: ChatRuntimeState,
  planView: ExecutionPlanView,
  executionGraph: StreamExecutionGraphPayload
): boolean {
  if (!hasExplicitVisiblePlan(planView, executionGraph)) {
    return false
  }

  const finishedCount = planView.summary.completed + planView.summary.skipped
  const isFullyDone = planView.summary.total > 0 && finishedCount === planView.summary.total

  return !(runtime.status === 'completed' && isFullyDone)
}

export function ChatExecutionPlanPanel({
  runtime,
  executionGraph,
}: ChatExecutionPlanPanelProps): React.ReactElement | null {
  const { t, locale } = useI18n()
  const planView = executionGraph?.planView ?? null

  if (!executionGraph || !planView || !shouldShowPlanPanel(runtime, planView, executionGraph)) {
    return null
  }

  const activeStep = getActiveStep(planView)
  const completedCount = planView.summary.completed + planView.summary.skipped
  const currentLabel = locale === 'zh-CN' ? '当前' : 'Current'

  return (
    <section className={styles.root} aria-label={t('chat.executionPlanTitle')}>
      <div className={styles.header}>
        <div className={styles.titleBlock}>
          <p className={styles.title}>{t('chat.executionPlanTitle')}</p>
          {activeStep ? (
            <p className={styles.subtitle}>
              {currentLabel}: {activeStep.title}
            </p>
          ) : null}
        </div>
        <span className={styles.progress}>
          {completedCount}/{planView.summary.total}
        </span>
      </div>

      <div className={styles.list} role="list">
        {planView.steps.map((step) => {
          const tone = getStepTone(step)
          const displayStatus = getDisplayStepStatus(step)
          const detail = getStepDetail(step)
          const isActive = step.id === activeStep?.id || step.active

          return (
            <div
              key={step.id}
              className={cx(
                'item',
                `item${tone[0].toUpperCase()}${tone.slice(1)}` as keyof typeof styles,
                isActive && 'itemActive'
              )}
              role="listitem"
            >
              <span className={styles.icon} aria-hidden>
                {getStepIcon(step)}
              </span>
              <div className={styles.content}>
                <div className={styles.stepHeader}>
                  <p className={styles.stepTitle}>{step.title}</p>
                  <span className={styles.stepStatus}>{getStatusLabel(displayStatus, locale)}</span>
                </div>
                {detail ? <p className={styles.stepDetail}>{detail}</p> : null}
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}
