import { Children, type ReactNode } from 'react'

import { isEmpty } from '@velaros/core'
import type { AppLocale, StreamExecutionGraphPayload } from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import type { ChatTraceTone } from '@utils/chat/chatTrace.utils'
import { translateMessage } from '@/i18n'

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
  args?: Record<string, any>
  result?: any
  error?: string
  isRunning: boolean
}

export type ExecutionTask = NonNullable<StreamExecutionGraphPayload>['tasks'][number]

export function getDebugTabOptions(locale: AppLocale): Array<{ value: DebugTab; label: string }> {
  return [
    { value: 'prompt', label: translateMessage(locale, 'debug.tabs.prompt') },
    { value: 'execution', label: translateMessage(locale, 'debug.tabs.execution') },
    { value: 'context', label: translateMessage(locale, 'debug.tabs.context') },
    { value: 'tools', label: translateMessage(locale, 'debug.tabs.tools') },
  ]
}

export function getRoleLabel(roleId: string, locale: AppLocale): string {
  switch (roleId) {
    case 'primary-agent':
      return translateMessage(locale, 'debug.roleLabels.primaryAgent')
    case 'chat':
      return translateMessage(locale, 'debug.roleLabels.chat')
    case 'operator':
      return translateMessage(locale, 'debug.roleLabels.operator')
    case 'architect':
      return translateMessage(locale, 'debug.roleLabels.architect')
    case 'coder':
      return translateMessage(locale, 'debug.roleLabels.coder')
    default:
      return roleId
  }
}

export function getWorkflowLabel(workflowType: string, locale: AppLocale): string {
  switch (workflowType) {
    case 'chat':
      return translateMessage(locale, 'debug.workflowLabels.chat')
    case 'system-task':
      return translateMessage(locale, 'debug.workflowLabels.systemTask')
    case 'coding-task':
      return translateMessage(locale, 'debug.workflowLabels.codingTask')
    case 'architecture-task':
      return translateMessage(locale, 'debug.workflowLabels.architectureTask')
    default:
      return workflowType
  }
}

export function getExpectedOutputLabel(expectedOutput: string, locale: AppLocale): string {
  switch (expectedOutput) {
    case 'conversation':
      return translateMessage(locale, 'debug.expectedOutputLabels.conversation')
    case 'task-result':
      return translateMessage(locale, 'debug.expectedOutputLabels.taskResult')
    case 'plan':
      return translateMessage(locale, 'debug.expectedOutputLabels.plan')
    case 'implementation':
      return translateMessage(locale, 'debug.expectedOutputLabels.implementation')
    default:
      return expectedOutput
  }
}

export function getPlanKindLabel(kind: string, locale: AppLocale): string {
  switch (kind) {
    case 'respond':
      return translateMessage(locale, 'debug.planKindLabels.respond')
    case 'prepare':
      return translateMessage(locale, 'debug.planKindLabels.prepare')
    case 'implement':
      return translateMessage(locale, 'debug.planKindLabels.implement')
    case 'synthesize':
      return translateMessage(locale, 'debug.planKindLabels.synthesize')
    default:
      return kind
  }
}

export function getPlanModeLabel(mode: string, locale: AppLocale): string {
  switch (mode) {
    case 'self':
      return translateMessage(locale, 'debug.planModeLabels.self')
    case 'delegated':
      return translateMessage(locale, 'debug.planModeLabels.delegated')
    default:
      return mode
  }
}

export function getPlanStatusLabel(status: string, locale: AppLocale): string {
  switch (status) {
    case 'pending':
      return translateMessage(locale, 'debug.planStatusLabels.pending')
    case 'delegated':
      return translateMessage(locale, 'debug.planStatusLabels.delegated')
    case 'running':
      return translateMessage(locale, 'debug.planStatusLabels.running')
    case 'completed':
      return translateMessage(locale, 'debug.planStatusLabels.completed')
    case 'failed':
      return translateMessage(locale, 'debug.planStatusLabels.failed')
    case 'skipped':
      return translateMessage(locale, 'debug.planStatusLabels.skipped')
    default:
      return status
  }
}

export function getRecommendedActionLabel(kind: string, locale: AppLocale): string {
  switch (kind) {
    case 'self':
      return translateMessage(locale, 'debug.recommendedActionLabels.self')
    case 'delegate':
      return translateMessage(locale, 'debug.recommendedActionLabels.delegate')
    case 'wait':
      return translateMessage(locale, 'debug.recommendedActionLabels.wait')
    case 'done':
      return translateMessage(locale, 'debug.recommendedActionLabels.done')
    default:
      return kind
  }
}

export function getExecutionAdviceLabel(mode: string, locale: AppLocale): string {
  switch (mode) {
    case 'auto-continue':
      return translateMessage(locale, 'debug.executionAdviceLabels.autoContinue')
    case 'prompt-delegation':
      return translateMessage(locale, 'debug.executionAdviceLabels.promptDelegation')
    case 'wait':
      return translateMessage(locale, 'debug.executionAdviceLabels.wait')
    case 'completed':
      return translateMessage(locale, 'debug.executionAdviceLabels.completed')
    default:
      return mode
  }
}

export function getRuntimeSourceLabel(source: string, locale: AppLocale): string {
  switch (source) {
    case 'provider-pool':
      return translateMessage(locale, 'debug.runtimeSourceLabels.providerPool')
    case 'chat-config':
      return translateMessage(locale, 'debug.runtimeSourceLabels.chatConfig')
    default:
      return source
  }
}

export function renderBlocks(blocks: ReactNode[], locale: AppLocale): ReactNode {
  return !isEmpty(blocks) ? (
    <Stack gap="sm">{Children.toArray(blocks)}</Stack>
  ) : (
    <Paragraph spacing="none" className={styles.empty}>
      {translateMessage(locale, 'debug.noData')}
    </Paragraph>
  )
}

export function renderSection(title: string, value: ReactNode, reactKey?: string): ReactNode {
  return (
    <section key={reactKey} className={styles.block}>
      <Paragraph spacing="none" className={styles.blockTitle}>
        {title}
      </Paragraph>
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
      return translateMessage(locale, 'debug.taskStatus.pending')
    case 'running':
      return translateMessage(locale, 'debug.taskStatus.running')
    case 'awaiting_confirmation':
      return translateMessage(locale, 'debug.taskStatus.awaitingConfirmation')
    case 'awaiting_input':
      return translateMessage(locale, 'debug.taskStatus.awaitingInput')
    case 'aborted':
      return translateMessage(locale, 'debug.taskStatus.aborted')
    case 'completed':
      return translateMessage(locale, 'debug.taskStatus.completed')
    case 'failed':
      return translateMessage(locale, 'debug.taskStatus.failed')
  }
}
