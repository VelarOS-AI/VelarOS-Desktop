
import type { SelfIterationTargetChatResult } from '@shared/types'
import { type TargetChatTranscriptEntry } from '@/features/devConsole/models/devConsolePageState.types'
import { type DevConsoleTargetStatusFormatters } from '@/features/devConsole/models/devConsolePageStatusFormatters'
import type { MessageKey } from '@/i18n'

/** Manual 目标 Chat IPC 超时：与原先 `useDevConsolePageModel` 内联常量一致。 */
export const DEV_CONSOLE_MANUAL_TARGET_CHAT_TIMEOUT_MS = 90_000

function createTargetChatEntryId(prefix: string): string {
  return `target-chat-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function appendTargetChatSlice(
  prev: readonly TargetChatTranscriptEntry[],
  input: {
    hostText: string
    replyText: string
    detail: string
    result: SelfIterationTargetChatResult
    now: number
  }
): TargetChatTranscriptEntry[] {
  const targetTimestamp = input.result.generatedAt || input.now
  return [
    ...prev,
    {
      id: createTargetChatEntryId('host'),
      role: 'user' as const,
      text: input.hostText,
      detail: null,
      timestamp: input.now,
    },
    {
      id: createTargetChatEntryId('target'),
      role: 'assistant' as const,
      text: input.replyText,
      detail: input.detail,
      tone: input.result.error ? ('error' as const) : ('default' as const),
      timestamp: targetTimestamp,
    },
  ].slice(-48)
}

export function targetChatReplyText(
  result: SelfIterationTargetChatResult,
  translate: (key: MessageKey) => string
): string {
  if (result.error) {
    return result.error
  }

  return (
    result.status?.lastAssistantText ??
    (result.sent
      ? translate('devConsole.targetChatNoReply')
      : translate('devConsole.targetChatNotSent'))
  )
}

export function targetChatDetailLines(
  result: SelfIterationTargetChatResult,
  formatters: Pick<
    DevConsoleTargetStatusFormatters,
    'formatTargetRuntimeStatus' | 'formatTargetProcessStatus'
  >,
  translate: (key: MessageKey) => string
): string {
  const status = result.status
  const target = result.target
  const detail = [
    `${translate('devConsole.targetChatRuntime')}: ${formatters.formatTargetRuntimeStatus(status?.runtimeStatus)}`,
    `${translate('devConsole.targetChatBranch')}: ${target.workspace?.branchName ?? '-'}`,
    `${translate('devConsole.targetChatTargetStatus')}: ${formatters.formatTargetProcessStatus(target.status)}`,
    `${translate('devConsole.pid')}: ${target.pid ?? '-'}`,
    `${translate('devConsole.debugPort')}: ${result.debugPort ?? '-'}`,
    `${translate('devConsole.targetChatMessageCount')}: ${status?.messageCount ?? 0}`,
    status?.lastTraceSummary
      ? `${translate('devConsole.targetChatLastTrace')}: ${status.lastTraceSummary}`
      : null,
  ]

  return detail.filter((line): line is string => isNotNull(line)).join('\n')
}
