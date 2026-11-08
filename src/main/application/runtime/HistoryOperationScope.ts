import { isEmpty, isPresent } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

/** 聊天存储的写入准入、会话删除与应用退出共用同一批在途回执。 */
export class HistoryOperationScope {
  private readonly pending = new Map<Promise<unknown>, Nullable<string>>()
  private readonly closedSessions = new Set<string>()
  private readonly deletions = new Map<string, { promise: Promise<void>; complete: boolean }>()
  private closing?: Promise<void>

  public assertOpen(sessionId?: string): void {
    if (this.closing || (sessionId && this.closedSessions.has(sessionId)))
      throw userFacingError('STORAGE_RESOURCE_CLOSED', 'Chat history is closed.', {
        key: 'errors.storage.sessionClosed',
      })
  }

  public isDeleted(sessionId: string): boolean {
    return this.deletions.get(sessionId)?.complete === true
  }

  public track<T>(sessionId: Nullable<string>, operation: Promise<T>): Promise<T> {
    this.pending.set(operation, sessionId)
    void operation.then(
      () => this.pending.delete(operation),
      () => this.pending.delete(operation)
    )
    return operation
  }

  public deleteSession(
    sessionId: string,
    onDeleting: () => void,
    deleteStored: () => Promise<void>
  ): Promise<void> {
    this.assertOpen()
    const existing = this.deletions.get(sessionId)
    if (existing) return existing.promise
    this.closedSessions.add(sessionId)
    onDeleting()
    const deletion = this.track(null, deleteStored())
    const receipt = { promise: deletion, complete: false }
    this.deletions.set(sessionId, receipt)
    void deletion.then(
      () => {
        receipt.complete = true
      },
      () => this.deletions.delete(sessionId)
    )
    return deletion
  }

  public close(dispose: () => Promise<void>): Promise<void> {
    this.closing ??= dispose()
    return this.closing
  }

  public async drain(sessionId?: string): Promise<void> {
    const failures: unknown[] = []
    for (;;) {
      const operations = [...this.pending]
        .filter(([, id]) => !isPresent(sessionId) || id === sessionId)
        .map(([operation]) => operation)
      if (isEmpty(operations)) break
      const results = await Promise.allSettled(operations)
      for (const result of results) if (result.status === 'rejected') failures.push(result.reason)
    }
    if (!isEmpty(failures)) throw new AggregateError(failures, 'Pending history operations failed')
  }
}
