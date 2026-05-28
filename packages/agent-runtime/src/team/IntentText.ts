
import type { ModelMessage } from 'ai'

class IntentTextExtractor {
  public extractLatestUserText(messages: ModelMessage[]): string {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index]
      if (message.role !== 'user') {
        continue
      }

      if (isString(message.content)) {
        return message.content.trim()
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
        return text
      }
    }

    return ''
  }
}

export { IntentTextExtractor }
export { IntentTextExtractor as TeamIntentMessageTextExtractor }
