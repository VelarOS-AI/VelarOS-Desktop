import React from 'react'
import type {
  AppLocale,
  ExecutionEventRecord,
  ExecutionPlanView,
  StreamExecutionGraphPayload,
} from '@shared/types'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import { formatDebugValue, type ChatTraceTone } from '@/utils/chat/chatTrace.utils'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'
import {
  formatExecutionTaskStatus,
  getExecutionAdviceLabel,
  getExpectedOutputLabel,
  getPlanKindLabel,
  getPlanModeLabel,
  getPlanStatusLabel,
  getRecommendedActionLabel,
  getRoleLabel,
  getWorkflowLabel,
  renderBlocks,
  renderSection,
  type DisclosureItem,
  type ExecutionTask,
} from '../panel/ChatDebug.shared'

function translate(
  locale: AppLocale,
  key: Parameters<typeof readMessage>[1],
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

function getTaskDepth(taskId: string | null, taskById: Map<string, ExecutionTask>): number {
  let depth = 0
  let cursor = taskId ? (taskById.get(taskId) ?? null) : null

  while (cursor?.parentTaskId) {
    depth += 1
    cursor = taskById.get(cursor.parentTaskId) ?? null
  }

  return depth
}

function buildExecutionContent(
  task: ExecutionTask,
  depth: number,
  locale: AppLocale
): React.ReactNode {
  const blocks: React.ReactNode[] = []
  const roleLabel = task.roleId
    ? getRoleLabel(task.roleId, locale)
    : translate(locale, 'debug.executionUnknownRole')

  blocks.push(
    renderSection(
      translate(locale, 'debug.executionRole'),
      <p className={styles.empty}>
        {roleLabel}
        {task.roleId ? ` · ${task.roleId}` : ''}
      </p>
    )
  )

  if (task.workflowType) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionWorkflow'),
        <p className={styles.empty}>{getWorkflowLabel(task.workflowType, locale)}</p>
      )
    )
  }

  if (task.expectedOutput) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionExpectedOutput'),
        <p className={styles.empty}>{getExpectedOutputLabel(task.expectedOutput, locale)}</p>
      )
    )
  }

  blocks.push(
    renderSection(
      translate(locale, 'debug.executionInstruction'),
      <pre className={styles.code}>{task.instruction}</pre>
    )
  )

  if (task.delegation) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionDelegation'),
        <pre className={styles.code}>
          {formatDebugValue({
            targetRoleId: task.delegation.targetRoleId,
            delegatedByRoleId: task.delegation.delegatedByRoleId,
            expectedOutput: task.delegation.expectedOutput,
            authorizedToolCategories: task.delegation.authorizedToolCategories,
            authorizedContext: task.delegation.authorizedContext ?? null,
            canDelegateFurther: task.delegation.canDelegateFurther,
          })}
        </pre>
      )
    )
  }

  if (task.suggestedNextRoles?.length) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionSuggestedNextRoles'),
        <p className={styles.empty}>
          {task.suggestedNextRoles.map((roleId) => getRoleLabel(roleId, locale)).join(' · ')}
        </p>
      )
    )
  }

  if (task.executionPlan?.length) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionRecommendedPlan'),
        <pre className={styles.code}>
          {formatDebugValue(
            task.executionPlan.map((step) => ({
              id: step.id,
              title: step.title,
              roleId: step.roleId,
              kind: getPlanKindLabel(step.kind, locale),
              mode: getPlanModeLabel(step.mode, locale),
              required: step.required,
              actionable: step.actionable,
              dependsOn: step.dependsOn,
              status: getPlanStatusLabel(step.status, locale),
              linkedTaskId: step.taskId,
              objective: step.objective,
            }))
          )}
        </pre>
      )
    )
  }

  if (task.recommendedAction) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionCurrentRecommendedAction'),
        <pre className={styles.code}>
          {formatDebugValue({
            kind: getRecommendedActionLabel(task.recommendedAction.kind, locale),
            roleId: task.recommendedAction.roleId,
            title: task.recommendedAction.title,
            objective: task.recommendedAction.objective,
            planStepId: task.recommendedAction.planStepId,
            blockingStepIds: task.recommendedAction.blockingStepIds,
          })}
        </pre>
      )
    )
  }

  if (task.result) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionResult'),
        <pre className={styles.code}>{task.result}</pre>
      )
    )
  }

  if (task.error) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionError'),
        <pre className={styles.code}>{task.error}</pre>
      )
    )
  }

  if (task.parentTaskId) {
    blocks.push(
      renderSection(
        translate(locale, 'debug.executionHierarchy'),
        <p className={styles.empty}>
          {translate(locale, 'debug.executionChildDepth', { depth: depth + 1 })}
        </p>
      )
    )
  }

  return renderBlocks(blocks, locale)
}

function getPlanTone(status: ExecutionPlanView['steps'][number]['status']): ChatTraceTone {
  switch (status) {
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

function buildPlanViewContent(
  planView: ExecutionPlanView,
  locale: AppLocale
): React.ReactNode {
  const progressText = translate(locale, 'debug.executionPlanProgressValue', {
    completed: planView.summary.completed + planView.summary.skipped,
    total: planView.summary.total,
  })

  return renderBlocks(
    [
      renderSection(
        translate(locale, 'debug.executionPlanOwner'),
        <p className={styles.empty}>{planView.taskTitle}</p>
      ),
      renderSection(
        translate(locale, 'debug.executionPlanProgress'),
        <p className={styles.empty}>{progressText}</p>
      ),
      renderSection(
        translate(locale, 'debug.executionPlanSteps'),
        <div className={styles.planList}>
          {planView.steps.map((step, index) => {
            const tone = getPlanTone(step.status)
            const toneClassName = `planStep${tone[0].toUpperCase()}${tone.slice(1)}` as const

            return (
              <div
                key={step.id}
                className={`${styles.planStep} ${styles[toneClassName]} ${
                  step.active ? styles.planStepActive : ''
                }`}
              >
                <div className={styles.planStepIndex}>{index + 1}</div>
                <div className={styles.planStepBody}>
                  <div className={styles.planStepHeader}>
                    <p className={styles.planStepTitle}>{step.title}</p>
                    <span className={styles.planStepStatus}>
                      {getPlanStatusLabel(step.status, locale)}
                    </span>
                  </div>
                  <p className={styles.planStepMeta}>
                    {[
                      getRoleLabel(step.roleId, locale),
                      getPlanKindLabel(step.kind, locale),
                      getPlanModeLabel(step.mode, locale),
                    ].join(' · ')}
                  </p>
                  {step.objective ? (
                    <p className={styles.planStepObjective}>{step.objective}</p>
                  ) : null}
                  {step.blockedBy.length ? (
                    <p className={styles.planStepMeta}>
                      {translate(locale, 'debug.executionBlockingSteps')}: {step.blockedBy.join(' · ')}
                    </p>
                  ) : null}
                  {step.linkedTaskTitle ? (
                    <p className={styles.planStepMeta}>
                      {translate(locale, 'debug.executionLinkedTask')}: {step.linkedTaskTitle}
                    </p>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      ),
      planView.executionAdvice
        ? renderSection(
            translate(locale, 'debug.executionCurrentAdvice'),
            <p className={styles.empty}>
              {getExecutionAdviceLabel(planView.executionAdvice.mode, locale)}
              {' · '}
              {planView.executionAdvice.title}
            </p>
          )
        : null,
    ].filter(Boolean) as React.ReactNode[],
    locale
  )
}

function getExecutionEventTone(event: ExecutionEventRecord): ChatTraceTone {
  switch (event.severity) {
    case 'success':
      return 'success'
    case 'warning':
      return 'warning'
    case 'error':
      return 'error'
    case 'info':
    default:
      return event.kind === 'task-status-changed' && event.payload.status === 'running'
        ? 'running'
        : 'neutral'
  }
}

function getExecutionEventKindLabel(kind: ExecutionEventRecord['kind'], locale: AppLocale): string {
  switch (kind) {
    case 'execution-created':
      return translate(locale, 'debug.executionEventKinds.executionCreated')
    case 'execution-status-changed':
      return translate(locale, 'debug.executionEventKinds.executionStatusChanged')
    case 'runtime-state-captured':
      return translate(locale, 'debug.executionEventKinds.runtimeStateCaptured')
    case 'turn-context-captured':
      return translate(locale, 'debug.executionEventKinds.turnContextCaptured')
    case 'assistant-output-captured':
      return translate(locale, 'debug.executionEventKinds.assistantOutputCaptured')
    case 'tool-call-started':
      return translate(locale, 'debug.executionEventKinds.toolCallStarted')
    case 'tool-call-completed':
      return translate(locale, 'debug.executionEventKinds.toolCallCompleted')
    case 'task-created':
      return translate(locale, 'debug.executionEventKinds.taskCreated')
    case 'task-status-changed':
      return translate(locale, 'debug.executionEventKinds.taskStatusChanged')
    case 'task-focus-changed':
      return translate(locale, 'debug.executionEventKinds.taskFocusChanged')
    case 'plan-updated':
      return translate(locale, 'debug.executionEventKinds.planUpdated')
    case 'plan-step-updated':
      return translate(locale, 'debug.executionEventKinds.planStepUpdated')
  }
}

function buildExecutionEventContent(
  event: ExecutionEventRecord,
  locale: AppLocale
): React.ReactNode {
  return renderBlocks(
    [
      renderSection(
        translate(locale, 'debug.executionEventMessage'),
        <p className={styles.empty}>{event.message}</p>
      ),
      event.taskId
        ? renderSection(
            translate(locale, 'debug.executionEventTask'),
            <p className={styles.empty}>{event.taskId}</p>
          )
        : null,
      event.planStepId
        ? renderSection(
            translate(locale, 'debug.executionEventPlanStep'),
            <p className={styles.empty}>{event.planStepId}</p>
          )
        : null,
      Object.keys(event.payload).length
        ? renderSection(
            translate(locale, 'debug.executionEventPayload'),
            <pre className={styles.code}>{formatDebugValue(event.payload)}</pre>
          )
        : null,
    ].filter(Boolean) as React.ReactNode[],
    locale
  )
}

export function buildExecutionItems(
  executionGraph: StreamExecutionGraphPayload | undefined,
  locale: AppLocale
): DisclosureItem[] {
  if (!executionGraph) {
    return []
  }

  const taskById = new Map(executionGraph.tasks.map((task) => [task.id, task]))
  const currentTask = executionGraph.currentTaskId
    ? (taskById.get(executionGraph.currentTaskId) ?? null)
    : null
  const executionAdvice = executionGraph.currentExecutionAdvice
  const recommendedAction = executionGraph.currentRecommendedAction
  const planView = executionGraph.planView
  const eventItems = executionGraph.events.map((event) => ({
    id: event.id,
    timestamp: event.timestamp,
    tone: getExecutionEventTone(event),
    title: event.title,
    description: getExecutionEventKindLabel(event.kind, locale),
    content: buildExecutionEventContent(event, locale),
  }))
  const planViewItem = planView
    ? [
        {
          id: '__current-plan-view__',
          timestamp:
            Math.max(
              ...planView.steps.map((step) => step.updatedAt ?? 0),
              currentTask?.updatedAt ?? 0,
              currentTask?.createdAt ?? 0
            ) || 0,
          tone: planView.summary.failed
            ? ('error' as const)
            : planView.summary.running || planView.summary.delegated
              ? ('running' as const)
              : planView.summary.completed + planView.summary.skipped === planView.summary.total
                ? ('success' as const)
                : ('neutral' as const),
          title: translate(locale, 'debug.executionPlanView'),
          description: translate(locale, 'debug.executionPlanProgressValue', {
            completed: planView.summary.completed + planView.summary.skipped,
            total: planView.summary.total,
          }),
          content: buildPlanViewContent(planView, locale),
        },
      ]
    : []
  const recommendedActionItem = executionAdvice
    ? [
        {
          id: '__current-recommended-action__',
          timestamp: currentTask?.updatedAt || currentTask?.createdAt || 0,
          tone: 'running' as const,
          title: translate(locale, 'debug.executionCurrentAdvice'),
          description: [
            getExecutionAdviceLabel(executionAdvice.mode, locale),
            executionAdvice.roleId ? getRoleLabel(executionAdvice.roleId, locale) : null,
          ]
            .filter(Boolean)
            .join(' · '),
          content: renderBlocks(
            [
              renderSection(
                translate(locale, 'debug.executionTitle'),
                <p className={styles.empty}>{executionAdvice.title}</p>
              ),
              renderSection(
                translate(locale, 'debug.executionObjective'),
                <pre className={styles.code}>{executionAdvice.objective}</pre>
              ),
              renderSection(
                translate(locale, 'debug.executionReason'),
                <p className={styles.empty}>{executionAdvice.reason}</p>
              ),
              recommendedAction
                ? renderSection(
                    translate(locale, 'debug.executionRecommendedAction'),
                    <p className={styles.empty}>
                      {getRecommendedActionLabel(recommendedAction.kind, locale)}
                    </p>
                  )
                : null,
              executionAdvice.blockingStepIds.length
                ? renderSection(
                    translate(locale, 'debug.executionBlockingSteps'),
                    <p className={styles.empty}>{executionAdvice.blockingStepIds.join(' · ')}</p>
                  )
                : renderSection(
                    translate(locale, 'debug.executionBlockingSteps'),
                    <p className={styles.empty}>{translate(locale, 'debug.executionNone')}</p>
                  ),
            ].filter(Boolean) as React.ReactNode[],
            locale
          ),
        },
      ]
    : []

  const taskItems = [...executionGraph.tasks]
    .sort((left, right) => left.createdAt - right.createdAt)
    .map((task) => {
      const depth = getTaskDepth(task.id, taskById)
      const tone: ChatTraceTone = task.error
        ? 'error'
        : task.status === 'completed'
          ? 'success'
          : task.status === 'running'
            ? 'running'
            : 'neutral'

      return {
        id: task.id,
        timestamp: task.updatedAt || task.createdAt,
        tone,
        title: `${'　'.repeat(depth)}${task.title}`,
        description: [
          formatExecutionTaskStatus(task.status, locale),
          task.roleId
            ? getRoleLabel(task.roleId, locale)
            : translate(locale, 'debug.executionUnknownRole'),
          task.workflowType ? getWorkflowLabel(task.workflowType, locale) : null,
        ]
          .filter(Boolean)
          .join(' · '),
        content: buildExecutionContent(task, depth, locale),
      }
    })

  return [...planViewItem, ...recommendedActionItem, ...eventItems, ...taskItems]
}
