import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'
import type { SerializedMessage } from '@shared/types'
import { compactToolInputForModel } from '@shared/utils/toolResultSerialization'
import { AppError } from '../../../../shared/error'

type AssistantModelContentPart = { type: 'text'; text: string } | ToolCallPart
type UserModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; image: string; mediaType?: string }

function collapseRepeatedSequence<T>(
  values: T[],
  isEqual: (left: T, right: T) => boolean
): T[] {
  if (values.length < 2) {
    return values
  }

  for (let length = 1; length <= Math.floor(values.length / 2); length += 1) {
    if (values.length % length !== 0) {
      continue
    }

    let repeated = true
    for (let index = length; index < values.length; index += 1) {
      if (!isEqual(values[index], values[index % length])) {
        repeated = false
        break
      }
    }

    if (repeated) {
      return values.slice(0, length)
    }
  }

  return values
}

function normalizeTextBlocks(textBlocks: string[]): string[] {
  return collapseRepeatedSequence(textBlocks, (left, right) => left === right)
}

function dedupeSerializedToolCalls(
  toolCalls: SerializedMessage['toolCalls']
): SerializedMessage['toolCalls'] {
  const deduped: SerializedMessage['toolCalls'] = []
  const seenIndexes = new Map<string, number>()

  toolCalls.forEach((toolCall) => {
    const existingIndex = seenIndexes.get(toolCall.toolCallId)
    if (typeof existingIndex === 'number') {
      deduped[existingIndex] = toolCall
      return
    }

    seenIndexes.set(toolCall.toolCallId, deduped.length)
    deduped.push(toolCall)
  })

  return deduped
}

class ChatMessageHelper {
  toModelMessages(messages: SerializedMessage[]): ModelMessage[] {
    const modelMessages: ModelMessage[] = []

    for (const message of messages) {
      if (message.role === 'user') {
        const userContent = this.buildUserContent(message)
        if (userContent) {
          modelMessages.push({ role: 'user', content: userContent })
        }
        continue
      }

      const assistantContent = this.buildAssistantContent(message)
      if (assistantContent.length) {
        modelMessages.push({ role: 'assistant', content: assistantContent })
      }

      if (message.toolCalls.length) {
        modelMessages.push({ role: 'tool', content: this.buildToolResults(message) })
      }
    }

    return modelMessages
  }

  private buildUserContent(message: SerializedMessage): string | UserModelContentPart[] | null {
    const imageAttachments = message.imageAttachments ?? []
    const textParts = normalizeTextBlocks(
      message.textBlocks.map((text) => text.trim()).filter(Boolean)
    )

    if (!imageAttachments.length) {
      const text = textParts.join('\n').trim()
      return text || null
    }

    const content: UserModelContentPart[] = textParts.map((text) => ({
      type: 'text',
      text,
    }))

    for (const attachment of imageAttachments) {
      content.push({
        type: 'image',
        image: attachment.data,
        mediaType: attachment.mediaType,
      })
    }

    return content.length ? content : null
  }

  private buildAssistantContent(message: SerializedMessage): AssistantModelContentPart[] {
    const content: AssistantModelContentPart[] = []

    for (const text of normalizeTextBlocks(message.textBlocks)) {
      if (text.trim()) {
        content.push({ type: 'text', text })
      }
    }

    for (const toolCall of dedupeSerializedToolCalls(message.toolCalls)) {
      content.push({
        type: 'tool-call',
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        input: compactToolInputForModel(toolCall.args),
      })
    }

    return content
  }

  private buildToolResults(message: SerializedMessage): ToolResultPart[] {
    return dedupeSerializedToolCalls(message.toolCalls).map((toolCall) => ({
      type: 'tool-result',
      toolCallId: toolCall.toolCallId,
      toolName: toolCall.toolName,
      output: {
        type: 'text',
        value: this.requireSerializedResult(toolCall),
      },
    }))
  }

  private requireSerializedResult(
    toolCall: SerializedMessage['toolCalls'][number]
  ): string {
    if (typeof toolCall.serializedResult === 'string' && !toolCall.serializedResult.isBlank) {
      return toolCall.serializedResult
    }

    throw new AppError(
      'VALIDATION',
      `Tool call "${toolCall.toolCallId}" is missing serializedResult.`
    )
  }
}

export { ChatMessageHelper }
