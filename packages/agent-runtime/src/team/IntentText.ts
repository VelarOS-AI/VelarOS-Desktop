
import type { ModelMessage } from 'ai'

class IntentTextExtractor {
  public extractLatestUserText(messages: ModelMessage[]): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') {
        continue
      }

      if (typeof message.content === 'string') {
        return message.content.trim()
      }

      if (!Array.isArray(message.content)) {
        continue
      }

      const text = message.content
        .filter(
          (part): part is { type: 'text'; text: string } =>
            typeof part === 'object' &&
            isNotNull(part) &&
            'type' in part &&
            part.type === 'text' &&
            'text' in part &&
            typeof part.text === 'string'
        )
        .map((part) => part.text.trim())
        .filter(Boolean)
        .join('\n')
        .trim()

      if (!text.isBlank) {
        return text
      }
    }

    return ''
  }
}

export { IntentTextExtractor }
export { IntentTextExtractor as TeamIntentMessageTextExtractor }
