import { Children, type ReactNode } from 'react'
import type { AppLocale, StreamExecutionGraphPayload } from '@shared/types'
import { Stack } from '@/components/ui'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'
import type { ChatTraceTone } from '@/utils/chat/chatTrace.utils'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

export type DebugTab = 'prompt' | 'execution' | 'context' | 'tools'

export interface DisclosureItem {
  id: string
  timestamp: number
  tone: ChatTraceTone
  title: string
  description?: string
  content: ReactNode
}

export interface ToolTraceRecord {
  id: string
  timestamp: number
  toolName: string
  args?: Record<string, unknown>
  result?: unknown
  error?: string
  isRunning: boolean
}

export type ExecutionTask = NonNullable<StreamExecutionGraphPayload>['tasks'][number]

function translate(
  locale: AppLocale,
  key: Parameters<typeof readMessage>[1],
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

export function getDebugTabOptions(locale: AppLocale): Array<{ value: DebugTab; label: string }> {
  return [
    { value: 'prompt', label: translate(locale, 'debug.tabs.prompt') },
    { value: 'execution', label: translate(locale, 'debug.tabs.execution') },
    { value: 'context', label: translate(locale, 'debug.tabs.context') },
    { value: 'tools', label: translate(locale, 'debug.tabs.tools') },
  ]
}

export function getRoleLabel(roleId: string, locale: AppLocale): string {
  switch (roleId) {
    case 'chat':
      return translate(locale, 'debug.roleLabels.chat')
    case 'operator':
      return translate(locale, 'debug.roleLabels.operator')
    case 'architect':
      return translate(locale, 'debug.roleLabels.architect')
    case 'coder':
      return translate(locale, 'debug.roleLabels.coder')
    default:
      return roleId
  }
}

export function getWorkflowLabel(workflowType: string, locale: AppLocale): string {
  switch (workflowType) {
    case 'chat':
      return translate(locale, 'debug.workflowLabels.chat')
    case 'system-task':
      return translate(locale, 'debug.workflowLabels.systemTask')
    case 'coding-task':
      return translate(locale, 'debug.workflowLabels.codingTask')
    case 'architecture-task':
      return translate(locale, 'debug.workflowLabels.architectureTask')
    default:
      return workflowType
  }
}

export function getExpectedOutputLabel(expectedOutput: string, locale: AppLocale): string {
  switch (expectedOutput) {
    case 'conversation':
      return translate(locale, 'debug.expectedOutputLabels.conversation')
    case 'task-result':
      return translate(locale, 'debug.expectedOutputLabels.taskResult')
    case 'plan':
      return translate(locale, 'debug.expectedOutputLabels.plan')
    case 'implementation':
      return translate(locale, 'debug.expectedOutputLabels.implementation')
    default:
      return expectedOutput
  }
}

export function getPlanKindLabel(kind: string, locale: AppLocale): string {
  switch (kind) {
    case 'respond':
      return translate(locale, 'debug.planKindLabels.respond')
    case 'prepare':
      return translate(locale, 'debug.planKindLabels.prepare')
    case 'implement':
      return translate(locale, 'debug.planKindLabels.implement')
    case 'synthesize':
      return translate(locale, 'debug.planKindLabels.synthesize')
    default:
      return kind
  }
}

export function getPlanModeLabel(mode: string, locale: AppLocale): string {
  switch (mode) {
    case 'self':
      return translate(locale, 'debug.planModeLabels.self')
    case 'delegated':
      return translate(locale, 'debug.planModeLabels.delegated')
    default:
      return mode
  }
}

export function getPlanStatusLabel(status: string, locale: AppLocale): string {
  switch (status) {
    case 'pending':
      return translate(locale, 'debug.planStatusLabels.pending')
    case 'delegated':
      return translate(locale, 'debug.planStatusLabels.delegated')
    case 'running':
      return translate(locale, 'debug.planStatusLabels.running')
    case 'completed':
      return translate(locale, 'debug.planStatusLabels.completed')
    case 'failed':
      return translate(locale, 'debug.planStatusLabels.failed')
    case 'skipped':
      return translate(locale, 'debug.planStatusLabels.skipped')
    default:
      return status
  }
}

export function getRecommendedActionLabel(kind: string, locale: AppLocale): string {
  switch (kind) {
    case 'self':
      return translate(locale, 'debug.recommendedActionLabels.self')
    case 'delegate':
      return translate(locale, 'debug.recommendedActionLabels.delegate')
    case 'wait':
      return translate(locale, 'debug.recommendedActionLabels.wait')
    case 'done':
      return translate(locale, 'debug.recommendedActionLabels.done')
    default:
      return kind
  }
}

export function getExecutionAdviceLabel(mode: string, locale: AppLocale): string {
  switch (mode) {
    case 'auto-continue':
      return translate(locale, 'debug.executionAdviceLabels.autoContinue')
    case 'prompt-delegation':
      return translate(locale, 'debug.executionAdviceLabels.promptDelegation')
    case 'wait':
      return translate(locale, 'debug.executionAdviceLabels.wait')
    case 'completed':
      return translate(locale, 'debug.executionAdviceLabels.completed')
    default:
      return mode
  }
}

export function getRuntimeSourceLabel(source: string, locale: AppLocale): string {
  switch (source) {
    case 'provider-pool':
      return translate(locale, 'debug.runtimeSourceLabels.providerPool')
    case 'chat-config':
      return translate(locale, 'debug.runtimeSourceLabels.chatConfig')
    default:
      return source
  }
}

export function renderBlocks(blocks: ReactNode[], locale: AppLocale): ReactNode {
  return blocks.length ? (
    <Stack gap="sm">{Children.toArray(blocks)}</Stack>
  ) : (
    <p className={styles.empty}>{translate(locale, 'debug.noData')}</p>
  )
}

export function renderSection(title: string, value: ReactNode, reactKey?: string): ReactNode {
  return (
    <section key={reactKey} className={styles.block}>
      <p className={styles.blockTitle}>{title}</p>
      {value}
    </section>
  )
}

export function formatExecutionTaskStatus(
  status: ExecutionTask['status'],
  locale: AppLocale
): string {
  switch (status) {
    case 'pending':
      return translate(locale, 'debug.taskStatus.pending')
    case 'running':
      return translate(locale, 'debug.taskStatus.running')
    case 'awaiting_confirmation':
      return translate(locale, 'debug.taskStatus.awaitingConfirmation')
    case 'awaiting_input':
      return translate(locale, 'debug.taskStatus.awaitingInput')
    case 'aborted':
      return translate(locale, 'debug.taskStatus.aborted')
    case 'completed':
      return translate(locale, 'debug.taskStatus.completed')
    case 'failed':
      return translate(locale, 'debug.taskStatus.failed')
  }
}
