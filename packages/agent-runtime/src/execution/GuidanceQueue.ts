import type { ModelMessage } from 'ai'

function hasUserVisibleGuidance(message: ModelMessage): boolean {
  if (message.role !== 'user') {
    return false
  }

  if (isString(message.content)) {
    return !message.content.trim().isBlank
  }

  return hasArrayItems(message.content)
}

class ExecutionGuidanceQueue {
  private readonly messagesByExecutionId = new Map<string, ModelMessage[]>()

  public enqueue(executionId: string, message: ModelMessage): boolean {
    if (!hasUserVisibleGuidance(message)) {
      return false
    }

    this.messagesByExecutionId.set(executionId, [
      ...(this.messagesByExecutionId.get(executionId) ?? []),
      message,
    ])
    return true
  }

  public consume(executionId: string): Nullable<ModelMessage> {
    const messages = this.messagesByExecutionId.get(executionId)
    if (!messages || messages.isEmpty) {
      return null
    }

    const [message, ...remaining] = messages
    if (!remaining.isEmpty) {
      this.messagesByExecutionId.set(executionId, remaining)
    } else {
      this.messagesByExecutionId.delete(executionId)
    }

    return message
  }

  public clear(executionId: string): void {
    this.messagesByExecutionId.delete(executionId)
  }
}

export { ExecutionGuidanceQueue }
