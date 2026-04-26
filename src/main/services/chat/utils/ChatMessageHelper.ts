import type { ModelMessage, ToolCallPart, ToolResultPart } from 'ai'
import type { SerializedMessage } from '@shared/types'
import { AppError } from '../../../../shared/error'

type AssistantModelContentPart = { type: 'text'; text: string } | ToolCallPart
type UserModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; image: string; mediaType?: string }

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
    const textParts = message.textBlocks.map((text) => text.trim()).filter(Boolean)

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

    for (const text of message.textBlocks) {
      if (text.trim()) {
        content.push({ type: 'text', text })
      }
    }

    for (const toolCall of message.toolCalls) {
      content.push({
        type: 'tool-call',
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
        input: toolCall.args,
      })
    }

    return content
  }

  private buildToolResults(message: SerializedMessage): ToolResultPart[] {
    return message.toolCalls.map((toolCall) => ({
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
