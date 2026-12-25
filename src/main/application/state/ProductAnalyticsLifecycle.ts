import { Log } from '@velaros-ai/velaros/core'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

/** 独立于账号刷新，短会话和退出由同一串行上传队列处理。 */
export class ProductAnalyticsLifecycle {
  private readonly timers = new TimerScope({ name: 'ProductAnalytics' })
  private unsubscribe?: () => void
  constructor(
    private readonly sync: () => void,
    private readonly subscribe: (listener: () => void) => () => void,
    private readonly flush: () => Promise<void>
  ) {}
  public start(): void {
    if (this.unsubscribe) return
    this.sync()
    this.unsubscribe = this.subscribe(this.sync)
    this.timers.every(
      30_000,
      () => {
        void this.flush().catch((error: unknown) =>
          Log.tag('product-analytics').warn('采样失败', error)
        )
      },
      { unref: true }
    )
  }
  public async dispose(): Promise<void> {
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.timers.dispose()
  }
}
