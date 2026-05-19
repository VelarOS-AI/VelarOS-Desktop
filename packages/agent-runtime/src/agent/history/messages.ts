import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'

import { logRuntime } from '@velaros/core/logger'

const log = logRuntime.tag('AgentHistoryMessages')

class HistoryMessages {
  public extractAssistantToolCallIds(message: ModelMessage): string[] {
    if (message.role !== 'assistant' || !isArray(message.content)) {
      return []
    }

    return message.content
      .filter((part): part is ToolCallPart => this.isToolCallPart(part))
      .map((part) => part.toolCallId)
  }

  public extractToolResultIds(message: ModelMessage): string[] {
    if (message.role !== 'tool' || !isArray(message.content)) {
      return []
    }

    return message.content
      .filter((part): part is ToolResultPart => this.isToolResultPart(part))
      .map((part) => part.toolCallId)
  }

  public extractTextContent(message: ModelMessage): string {
    if (isString(message.content)) {
      return message.content
    }

    if (!isArray(message.content)) {
      return ''
    }

    return message.content
      .filter((part): part is { type: 'text'; text: string } =>isObject(part)
        && isPresent(part)
        && 'type' in part
        && (part as { type?: string }).type === 'text'
        && 'text' in part,
      )
      .map((part) => part.text)
      .join(' ')
  }

  public isToolCallPart(part: unknown): part is ToolCallPart {
    return isObject(part)
      && isPresent(part)
      && 'type' in part
      && (part as { type?: string }).type === 'tool-call'
      && 'toolCallId' in part
      && 'toolName' in part
      && 'input' in part
  }

  public isToolResultPart(part: unknown): part is ToolResultPart {
    return isObject(part)
      && isPresent(part)
      && 'type' in part
      && (part as { type?: string }).type === 'tool-result'
      && 'toolCallId' in part
      && 'toolName' in part
      && 'output' in part
  }

  public previewUnknown(value: unknown, maxLength: number): Nullable<string> {
    if (isString(value)) {
      return this.previewText(value, maxLength)
    }

    if (isNumber(value) || isBoolean(value)) {
      return this.previewText(String(value), maxLength)
    }

    if (!isPresent(value)) {
      return null
    }

    try {
      const serialized = JSON.stringify(value)
      if (!serialized || serialized === '{}' || serialized === '[]' || serialized === 'null') {
        return null
      }

      return this.previewText(serialized, maxLength)
    } catch (error) {
      log.debug('序列化未知历史消息片段失败，跳过预览', {
        error: String(error),
      })
      return null
    }
  }

  public previewText(text: string, maxLength: number): Nullable<string> {
    const normalized = text.trim().replace(/\s+/g, ' ')
    if (!normalized) {
      return null
    }

    return normalized.length > maxLength
      ? `${normalized.slice(0, maxLength)}…`
      : normalized
  }
}

export { HistoryMessages }
export { HistoryMessages as AgentHistoryMessageHelper }
