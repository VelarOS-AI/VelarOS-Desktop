import type { ModelMessage } from 'ai'

import { isBlank, isEmpty,isNonEmptyArray, isString } from '@velaros/core'

function hasUserVisibleGuidance(message: ModelMessage): boolean {
  if (message.role !== 'user') return false

  if (isString(message.content)) return !isBlank(message.content.trim())

  return isNonEmptyArray(message.content)
}

class ExecutionGuidanceQueue {
  private readonly messagesByExecutionId = new Map<string, ModelMessage[]>()

  public enqueue(executionId: string, message: ModelMessage): boolean {
    if (!hasUserVisibleGuidance(message)) return false

    this.messagesByExecutionId.set(executionId, [
      ...(this.messagesByExecutionId.get(executionId) ?? []),
      message,
    ])
    return true
  }

  public consume(executionId: string): Nullable<ModelMessage> {
    const messages = this.messagesByExecutionId.get(executionId)
    if (!messages || isEmpty(messages)) return null

    const [message, ...remaining] = messages
    if (!isEmpty(remaining)) {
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
