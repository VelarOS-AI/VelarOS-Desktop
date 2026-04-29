class BrowserSessionActionQueue {
  private readonly queues = new Map<string, Promise<unknown>>()

  run<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(sessionId) ?? Promise.resolve()
    const current = previous.catch(() => undefined).then(action)
    const tracked = current.catch(() => undefined).finally(() => {
      if (this.queues.get(sessionId) === tracked) {
        this.queues.delete(sessionId)
      }
    })

    this.queues.set(sessionId, tracked)
    return current
  }

  clear(sessionId: string): void {
    this.queues.delete(sessionId)
  }

  clearAll(): void {
    this.queues.clear()
  }
}

export { BrowserSessionActionQueue }
