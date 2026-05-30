/**
 * 轻量异步信号量：限制 CodeGraph CLI 子进程的并发数，
 * 避免在大型仓库上一次拉起过多 ~120MB 的捆绑 Node 进程。
 */
class AsyncSemaphore {
  private available: number
  private readonly waiters: Array<() => void> = []

  constructor(private readonly maxConcurrency: number) {
    this.available = Math.max(1, maxConcurrency)
  }

  public async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire()
    try {
      return await task()
    } finally {
      this.release()
    }
  }

  private async acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1
      return
    }
    await new Promise<void>((resolvePromise) => {
      this.waiters.push(resolvePromise)
    })
  }

  private release(): void {
    const next = this.waiters.shift()
    if (next) {
      next()
      return
    }
    this.available = Math.min(this.maxConcurrency, this.available + 1)
  }
}

export { AsyncSemaphore }
