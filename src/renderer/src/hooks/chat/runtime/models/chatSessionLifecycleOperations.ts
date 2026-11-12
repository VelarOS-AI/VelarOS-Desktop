import { AppError } from '@velaros-ai/velaros/core/error'

/** 记录归档、恢复和删除的实际目标；无关目标可以同时操作。 */
class ChatSessionLifecycleOperations {
  private pendingIds: ReadonlySet<string> = new Set()
  private readonly listeners = new Set<() => void>()

  public readonly snapshot = (): ReadonlySet<string> => this.pendingIds

  public readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  public begin(ids: readonly string[], conflictMessage: string): () => void {
    const targets = new Set(ids)
    if ([...targets].some((id) => this.pendingIds.has(id)))
      throw new AppError('CONFLICT', conflictMessage)
    this.pendingIds = new Set([...this.pendingIds, ...targets])
    this.notify()
    let released = false
    return () => {
      if (released) return
      released = true
      this.pendingIds = new Set([...this.pendingIds].filter((id) => !targets.has(id)))
      this.notify()
    }
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const chatSessionLifecycleOperations = new ChatSessionLifecycleOperations()
