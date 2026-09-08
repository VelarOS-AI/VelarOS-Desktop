import type { ScheduledTaskRunStatus, ScheduledTaskTranscriptBlock } from '@velaros/ipc'

interface ScheduledTaskRunOutcome {
  readonly status: Extract<ScheduledTaskRunStatus, 'success' | 'failed' | 'skipped'>
  readonly detail?: string
}

const MaxFailureDetailChars = 500

function finalAssistantText(blocks: readonly ScheduledTaskTranscriptBlock[]): string {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (block?.kind === 'text' && block.text.trim()) return block.text.trim()
  }
  return ''
}

/**
 * 无人值守任务的终态协议。
 *
 * Agent loop 正常返回只说明模型流和工具执行链没有抛异常，不等于业务目标完成。runner 的提示词
 * 已约定成功只回复“完成。”，阻塞/拒绝/失败则用一句话说明原因；这里在记录运行历史前兑现该
 * 协议，避免把“没有可用工具，无法执行”之类明确失败写成 success。
 */
function resolveScheduledTaskRunOutcome(
  blocks: readonly ScheduledTaskTranscriptBlock[]
): ScheduledTaskRunOutcome {
  const finalText = finalAssistantText(blocks)
  if (/^完成[。.]?$/u.test(finalText)) return { status: 'success' }
  if (!finalText) return { status: 'failed', detail: '定时任务 Agent 未返回明确的完成状态。' }
  const bounded = finalText.slice(0, MaxFailureDetailChars)
  return {
    status: 'failed',
    detail: `定时任务未确认完成：${bounded}${finalText.length > bounded.length ? '…' : ''}`,
  }
}

export { resolveScheduledTaskRunOutcome }
export type { ScheduledTaskRunOutcome }
