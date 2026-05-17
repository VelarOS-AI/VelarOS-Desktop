import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'

import { logRuntime } from '@velaros/core/logger'

const log = logRuntime.tag('AgentHistoryMessages')

class HistoryMessages {
  public extractAssistantToolCallIds(message: ModelMessage): string[] {
    if (message.role !== 'assistant' || !Array.isArray(message.content)) {
      return []
    }

    return message.content
      .filter((part): part is ToolCallPart => this.isToolCallPart(part))
      .map((part) => part.toolCallId)
  }

  public extractToolResultIds(message: ModelMessage): string[] {
    if (message.role !== 'tool' || !Array.isArray(message.content)) {
      return []
    }

    return message.content
      .filter((part): part is ToolResultPart => this.isToolResultPart(part))
      .map((part) => part.toolCallId)
  }

  public extractTextContent(message: ModelMessage): string {
    if (typeof message.content === 'string') {
      return message.content
    }

    if (!Array.isArray(message.content)) {
      return ''
    }

    return message.content
      .filter((part): part is { type: 'text'; text: string } =>
        typeof part === 'object'
        && part != null
        && 'type' in part
        && (part as { type?: string }).type === 'text'
        && 'text' in part,
      )
      .map((part) => part.text)
      .join(' ')
  }

  public isToolCallPart(part: unknown): part is ToolCallPart {
    return typeof part === 'object'
      && part != null
      && 'type' in part
      && (part as { type?: string }).type === 'tool-call'
      && 'toolCallId' in part
      && 'toolName' in part
      && 'input' in part
  }

  public isToolResultPart(part: unknown): part is ToolResultPart {
    return typeof part === 'object'
      && part != null
      && 'type' in part
      && (part as { type?: string }).type === 'tool-result'
      && 'toolCallId' in part
      && 'toolName' in part
      && 'output' in part
  }

  public previewUnknown(value: unknown, maxLength: number): Nullable<string> {
    if (typeof value === 'string') {
      return this.previewText(value, maxLength)
    }

    if (typeof value === 'number' || typeof value === 'boolean') {
      return this.previewText(String(value), maxLength)
    }

    if (value == null) {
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
