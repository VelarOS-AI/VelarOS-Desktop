import { AppError } from '@velaros-ai/velaros/core/error'

/** 归档与删除属于任务状态；互斥不随 React 重绘或视图重挂载失效。 */
class ChatSessionLifecycleOperations {
  private pendingId: Nullable<string> = null
  private readonly listeners = new Set<() => void>()

  public readonly snapshot = (): Nullable<string> => this.pendingId

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public begin(id: string, conflictMessage: string): () => void {
    if (this.pendingId) throw new AppError('CONFLICT', conflictMessage)
    this.pendingId = id
    this.notify()
    let released = false
    return () => {
      if (released) return
      released = true
      this.pendingId = null
      this.notify()
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const chatSessionLifecycleOperations = new ChatSessionLifecycleOperations()
