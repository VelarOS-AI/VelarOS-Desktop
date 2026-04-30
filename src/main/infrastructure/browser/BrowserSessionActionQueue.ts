/**
 * E2: 读写分离队列
 * - writeQueues: 串行执行写操作（click/fill/navigate 等），保证顺序
 * - 只读操作（isConcurrencySafe）直接并发，不入队列
 */
class BrowserSessionActionQueue {
  private readonly writeQueues = new Map<string, Promise<unknown>>()

  /** 写操作：串行排队执行 */
  run<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.writeQueues.get(sessionId) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(action)
    const tracked = current.catch(() => undefined).finally(() => {
      if (this.writeQueues.get(sessionId) === tracked) {
        this.writeQueues.delete(sessionId)
      }
    })

    this.writeQueues.set(sessionId, tracked)
    return current
  }

  /** E2: 只读操作，直接并发执行，不等待写队列 */
  runReadOnly<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    // 只读操作不阻塞写队列，也不被写队列阻塞
    return action()
  }

  clear(sessionId: string): void {
    this.writeQueues.delete(sessionId)
  }

  clearAll(): void {
    this.writeQueues.clear()
  }
}

export { BrowserSessionActionQueue }
