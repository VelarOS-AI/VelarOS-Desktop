import {
  type AppLocale,
  type ExecutionEventRecord,
  type ExecutionPlanView,
  type StreamExecutionGraphPayload,
} from '@velaros-ai/agent/protocol'
import { isEmpty,toNullable } from '@velaros-ai/core'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import type { ReactNode } from 'react'

import { type ChatTraceTone, formatDebugValue } from '@utils/chat/chatTrace.utils'
import { translateMessage } from '@/i18n'

import {
  type DisclosureItem,
  type ExecutionTask,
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
} from '../panel/ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

function getTaskDepth(taskId: Nullable<string>, taskById: Map<string, ExecutionTask>): number {
  let depth = 0
  let cursor = taskId ? (toNullable(taskById.get(taskId))) : null

  while (cursor?.parentTaskId) {
    depth += 1
    cursor = toNullable(taskById.get(cursor.parentTaskId))
  }

  return depth
}

function buildExecutionContent(task: ExecutionTask, depth: number, locale: AppLocale): ReactNode {
  const blocks: ReactNode[] = []
  const roleLabel = task.roleId
    ? getRoleLabel(task.roleId, locale)
    : translateMessage(locale, 'debug.executionUnknownRole')

  blocks.push(
    renderSection(
      translateMessage(locale, 'debug.executionRole'),
      <Paragraph spacing="none" className={styles.empty}>
        {roleLabel}
        {task.roleId ? ` · ${task.roleId}` : ''}
      </Paragraph>
    )
  )

  if (task.workflowType) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionWorkflow'),
        <Paragraph spacing="none" className={styles.empty}>
          {getWorkflowLabel(task.workflowType, locale)}
        </Paragraph>
      )
    )
  }

  if (task.expectedOutput) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionExpectedOutput'),
        <Paragraph spacing="none" className={styles.empty}>
          {getExpectedOutputLabel(task.expectedOutput, locale)}
        </Paragraph>
      )
    )
  }

  blocks.push(
    renderSection(
      translateMessage(locale, 'debug.executionInstruction'),
      <pre className={styles.code}>{task.instruction}</pre>
    )
  )

  if (task.delegation) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionDelegation'),
        <pre className={styles.code}>
          {formatDebugValue({
            targetRoleId: task.delegation.targetRoleId,
            delegatedByRoleId: task.delegation.delegatedByRoleId,
            expectedOutput: task.delegation.expectedOutput,
            authorizedToolCategories: task.delegation.authorizedToolCategories,
            authorizedContext: (toNullable(task.delegation.authorizedContext)),
            canDelegateFurther: task.delegation.canDelegateFurther,
          })}
        </pre>
      )
    )
  }

  if (!isEmpty(task.suggestedNextRoles)) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionSuggestedNextRoles'),
        <Paragraph spacing="none" className={styles.empty}>
          {task.suggestedNextRoles.map((roleId) => getRoleLabel(roleId, locale)).join(' · ')}
        </Paragraph>
      )
    )
  }

  if (!isEmpty(task.executionPlan)) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionRecommendedPlan'),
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
        translateMessage(locale, 'debug.executionCurrentRecommendedAction'),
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
        translateMessage(locale, 'debug.executionResult'),
        <pre className={styles.code}>{task.result}</pre>
      )
    )
  }

  if (task.error) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionError'),
        <pre className={styles.code}>{task.error}</pre>
      )
    )
  }

  if (task.parentTaskId) {
    blocks.push(
      renderSection(
        translateMessage(locale, 'debug.executionHierarchy'),
        <Paragraph spacing="none" className={styles.empty}>
          {translateMessage(locale, 'debug.executionChildDepth', { depth: depth + 1 })}
        </Paragraph>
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

function buildPlanViewContent(planView: ExecutionPlanView, locale: AppLocale): ReactNode {
  const progressText = translateMessage(locale, 'debug.executionPlanProgressValue', {
    completed: planView.summary.completed + planView.summary.skipped,
    total: planView.summary.total,
  })

  return renderBlocks(
    [
      renderSection(
        translateMessage(locale, 'debug.executionPlanOwner'),
        <Paragraph spacing="none" className={styles.empty}>
          {planView.taskTitle}
        </Paragraph>
      ),
      renderSection(
        translateMessage(locale, 'debug.executionPlanProgress'),
        <Paragraph spacing="none" className={styles.empty}>
          {progressText}
        </Paragraph>
      ),
      renderSection(
        translateMessage(locale, 'debug.executionPlanSteps'),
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
                    <Paragraph spacing="none" className={styles.planStepTitle}>
                      {step.title}
                    </Paragraph>
                    <Text className={styles.planStepStatus}>
                      {getPlanStatusLabel(step.status, locale)}
                    </Text>
                  </div>
                  <Paragraph spacing="none" className={styles.planStepMeta}>
                    {[
                      getRoleLabel(step.roleId, locale),
                      getPlanKindLabel(step.kind, locale),
                      getPlanModeLabel(step.mode, locale),
                    ].join(' · ')}
                  </Paragraph>
                  {!!step.objective && (
                    <Paragraph spacing="none" className={styles.planStepObjective}>
                      {step.objective}
                    </Paragraph>
                  )}
                  {!isEmpty(step.blockedBy) && (
                    <Paragraph spacing="none" className={styles.planStepMeta}>
                      {translateMessage(locale, 'debug.executionBlockingSteps')}:{' '}
                      {step.blockedBy.join(' · ')}
                    </Paragraph>
                  )}
                  {!!step.linkedTaskTitle && (
                    <Paragraph spacing="none" className={styles.planStepMeta}>
                      {translateMessage(locale, 'debug.executionLinkedTask')}:{' '}
                      {step.linkedTaskTitle}
                    </Paragraph>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      ),
      planView.executionAdvice
        ? renderSection(
            translateMessage(locale, 'debug.executionCurrentAdvice'),
            <Paragraph spacing="none" className={styles.empty}>
              {getExecutionAdviceLabel(planView.executionAdvice.mode, locale)}
              {' · '}
              {planView.executionAdvice.title}
            </Paragraph>
          )
        : null,
    ].filter((value) => !!value),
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
      return translateMessage(locale, 'debug.executionEventKinds.executionCreated')
    case 'execution-status-changed':
      return translateMessage(locale, 'debug.executionEventKinds.executionStatusChanged')
    case 'runtime-state-captured':
      return translateMessage(locale, 'debug.executionEventKinds.runtimeStateCaptured')
    case 'turn-context-captured':
      return translateMessage(locale, 'debug.executionEventKinds.turnContextCaptured')
    case 'assistant-output-captured':
      return translateMessage(locale, 'debug.executionEventKinds.assistantOutputCaptured')
    case 'tool-call-started':
      return translateMessage(locale, 'debug.executionEventKinds.toolCallStarted')
    case 'tool-call-progress':
      return translateMessage(locale, 'debug.executionEventKinds.toolCallProgress')
    case 'tool-call-metadata':
      return translateMessage(locale, 'debug.executionEventKinds.toolCallMetadata')
    case 'tool-call-completed':
      return translateMessage(locale, 'debug.executionEventKinds.toolCallCompleted')
    case 'task-created':
      return translateMessage(locale, 'debug.executionEventKinds.taskCreated')
    case 'task-status-changed':
      return translateMessage(locale, 'debug.executionEventKinds.taskStatusChanged')
    case 'task-focus-changed':
      return translateMessage(locale, 'debug.executionEventKinds.taskFocusChanged')
    case 'plan-updated':
      return translateMessage(locale, 'debug.executionEventKinds.planUpdated')
    case 'plan-step-updated':
      return translateMessage(locale, 'debug.executionEventKinds.planStepUpdated')
  }
}

function buildExecutionEventContent(event: ExecutionEventRecord, locale: AppLocale): ReactNode {
  return renderBlocks(
    [
      renderSection(
        translateMessage(locale, 'debug.executionEventMessage'),
        <Paragraph spacing="none" className={styles.empty}>
          {event.message}
        </Paragraph>
      ),
      event.taskId
        ? renderSection(
            translateMessage(locale, 'debug.executionEventTask'),
            <Paragraph spacing="none" className={styles.empty}>
              {event.taskId}
            </Paragraph>
          )
        : null,
      event.planStepId
        ? renderSection(
            translateMessage(locale, 'debug.executionEventPlanStep'),
            <Paragraph spacing="none" className={styles.empty}>
              {event.planStepId}
            </Paragraph>
          )
        : null,
      !isEmpty(Object.keys(event.payload))
        ? renderSection(
            translateMessage(locale, 'debug.executionEventPayload'),
            <pre className={styles.code}>{formatDebugValue(event.payload)}</pre>
          )
        : null,
    ].filter((value) => !!value),
    locale
  )
}

export function buildExecutionItems(
  executionGraph: LooseOptional<StreamExecutionGraphPayload>,
  locale: AppLocale
): DisclosureItem[] {
  if (!executionGraph) return []

  const taskById = new Map(executionGraph.tasks.map((task) => [task.id, task]))
  const currentTask = executionGraph.currentTaskId
    ? (toNullable(taskById.get(executionGraph.currentTaskId)))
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
          title: translateMessage(locale, 'debug.executionPlanView'),
          description: translateMessage(locale, 'debug.executionPlanProgressValue', {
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
          title: translateMessage(locale, 'debug.executionCurrentAdvice'),
          description: [
            getExecutionAdviceLabel(executionAdvice.mode, locale),
            executionAdvice.roleId ? getRoleLabel(executionAdvice.roleId, locale) : null,
          ]
            .filter((value) => !!value)
            .join(' · '),
          content: renderBlocks(
            [
              renderSection(
                translateMessage(locale, 'debug.executionTitle'),
                <Paragraph spacing="none" className={styles.empty}>
                  {executionAdvice.title}
                </Paragraph>
              ),
              renderSection(
                translateMessage(locale, 'debug.executionObjective'),
                <pre className={styles.code}>{executionAdvice.objective}</pre>
              ),
              renderSection(
                translateMessage(locale, 'debug.executionReason'),
                <Paragraph spacing="none" className={styles.empty}>
                  {executionAdvice.reason}
                </Paragraph>
              ),
              recommendedAction
                ? renderSection(
                    translateMessage(locale, 'debug.executionRecommendedAction'),
                    <Paragraph spacing="none" className={styles.empty}>
                      {getRecommendedActionLabel(recommendedAction.kind, locale)}
                    </Paragraph>
                  )
                : null,
              !isEmpty(executionAdvice.blockingStepIds)
                ? renderSection(
                    translateMessage(locale, 'debug.executionBlockingSteps'),
                    <Paragraph spacing="none" className={styles.empty}>
                      {executionAdvice.blockingStepIds.join(' · ')}
                    </Paragraph>
                  )
                : renderSection(
                    translateMessage(locale, 'debug.executionBlockingSteps'),
                    <Paragraph spacing="none" className={styles.empty}>
                      {translateMessage(locale, 'debug.executionNone')}
                    </Paragraph>
                  ),
            ].filter((value) => !!value),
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
            : translateMessage(locale, 'debug.executionUnknownRole'),
          task.workflowType ? getWorkflowLabel(task.workflowType, locale) : null,
        ]
          .filter((value) => !!value)
          .join(' · '),
        content: buildExecutionContent(task, depth, locale),
      }
    })

  return [...planViewItem, ...recommendedActionItem, ...eventItems, ...taskItems]
}
