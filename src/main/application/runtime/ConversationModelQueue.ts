/** 模型流的共享准入队列；只占用请求期间，脚本执行和等待子任务不占槽。 */
export class ConversationModelQueue {
  private active = 0
  private readonly waiting: Array<() => void> = []

  public constructor(private readonly concurrency: number) {}

  public acquire(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const abort = (): void => {
        const index = this.waiting.indexOf(start)
        if (index >= 0) this.waiting.splice(index, 1)
        reject(signal.reason)
      }
      const start = (): void => {
        signal.removeEventListener('abort', abort)
        this.active += 1
        let released = false
        resolve(() => {
          if (released) return
          released = true
          this.active -= 1
          this.waiting.shift()?.()
        })
      }
      if (this.active < this.concurrency) start()
      else {
        this.waiting.push(start)
        signal.addEventListener('abort', abort, { once: true })
      }
    })
  }
}
