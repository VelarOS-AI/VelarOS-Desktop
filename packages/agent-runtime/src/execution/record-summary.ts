
import type { ModelMessage } from 'ai'

/**
 * 执行摘要辅助器。
 *
 * 从模型消息序列中找最近一条用户消息，取其文本前 80 字符作为本次执行的可读 summary。
 * 当用户消息只是工具结果、二进制内容或全空白时退化为 “执行任务” 占位。
 */
class ExecRecordSummary {
  public buildExecutionSummary(messages: ModelMessage[]): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') {
        continue
      }

      if (isString(message.content)) {
        return message.content.trim().truncate(80) || '执行任务'
      }

      if (!isArray(message.content)) {
        continue
      }

      const text = message.content
        .filter((part): part is { type: 'text'; text: string } => {
          if (!isObject(part) || !isPresent(part)) {
            return false
          }
          const record = part as { type?: unknown; text?: unknown }
          return record.type === 'text' && isString(record.text)
        })
        .map((part) => part.text.trim())
        .filter(Boolean)
        .join('\n')
        .trim()

      if (!text.isBlank) {
        return text.truncate(80)
      }
    }

    return '执行任务'
  }
}

export { ExecRecordSummary }
export { ExecRecordSummary as ExecutionRecordSummaryHelper }
