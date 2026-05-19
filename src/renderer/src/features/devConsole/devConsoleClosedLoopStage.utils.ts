import type { SelfIterationRunRecord, SelfIterationTargetChatResult } from '@shared/types'
import type { Translate } from '@hooks/chat/config/chatConfigState.shared'

export type ClosedLoopStage =
  | 'prepare-ledger'
  | 'prepare-target'
  | 'inspect-target'
  | 'target-chat'
  | 'dispatch-model'
  | 'dispatch-complete'

export interface RunClosedLoopPassOptions {
  objective?: string
  files?: File[]
  run?: SelfIterationRunRecord
  supervisorLoop?: {
    round: number
    maxRounds: number
    reason?: string
  }
  clearComposer?: boolean
  armAutoRepair?: boolean
}

export interface ClosedLoopStageSnapshot {
  stage: ClosedLoopStage
  summary: Nullable<string>
  createdAt: number
}

export function readClosedLoopStage(value: unknown): Nullable<ClosedLoopStage> {
  switch (value) {
    case 'prepare-ledger':
    case 'prepare-target':
    case 'inspect-target':
    case 'target-chat':
    case 'dispatch-model':
    case 'dispatch-complete':
      return value
    default:
      return null
  }
}

export function formatClosedLoopStageForPrompt(stage: Nullable<ClosedLoopStageSnapshot>): Nullable<string> {
  return stage
    ? `Durable closed-loop stage: ${stage.stage} at ${new Date(stage.createdAt).toISOString()}${
        stage.summary ? ` (${stage.summary})` : ''
      }`
    : null
}

export function formatTargetChatResultForPrompt(result: Nullable<SelfIterationTargetChatResult>): string {
  if (!result) {
    return '分身对话结果：不可用。'
  }

  const status = result.status
  return [
    '[分身对话结果]',
    `已发送：${result.sent ? '是' : '否'}`,
    `错误：${result.error ?? '-'}`,
    `运行状态：${status?.runtimeStatus ?? '-'}`,
    `流式中：${status?.isStreaming ? '是' : '否'}`,
    `会话：${status?.sessionId ?? '-'} (${status?.sessionKind ?? '-'})`,
    `消息数：${status?.messageCount ?? 0}`,
    status?.lastAssistantText ? `分身最近回复：\n${status.lastAssistantText}` : null,
    status?.lastTraceSummary ? `分身最近执行：${status.lastTraceSummary}` : null,
  ]
    .filter((line): line is string => isPresent(line))
    .join('\n')
}

export function createTargetChatEntryId(prefix: string): string {
  return `target-chat-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function toStatusLabel(status: string): string {
  return status.replace(/-/g, ' ')
}

export function translateClosedLoopStageTitle(stage: ClosedLoopStage, translate: Translate): string {
  switch (stage) {
    case 'prepare-ledger':
      return translate('devConsole.closedLoopStage.prepareLedger')
    case 'prepare-target':
      return translate('devConsole.closedLoopStage.prepareTarget')
    case 'inspect-target':
      return translate('devConsole.closedLoopStage.inspectTarget')
    case 'target-chat':
      return translate('devConsole.closedLoopStage.targetChat')
    case 'dispatch-model':
      return translate('devConsole.closedLoopStage.dispatchModel')
    case 'dispatch-complete':
      return translate('devConsole.closedLoopStage.dispatchComplete')
  }
}
