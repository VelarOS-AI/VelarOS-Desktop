/** 设置页的一次安装请求。暂停只阻塞网络归档，等待用户时不消耗安装超时。 */
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { PluginLimits } from '../../domain/rules/PluginRules'

export class FeatureInstallTask {
  private readonly controller = new AbortController()
  public readonly signal = this.controller.signal
  private readonly timers = new TimerScope({ name: 'FeatureInstall' })
  private remaining = PluginLimits.timeoutMs
  private started = 0
  private resume?: PromiseWithResolvers<void>
  private report?: (phase: 'downloading' | 'paused') => void

  public constructor(
    public readonly requestId: string,
    public readonly updateVersion?: string
  ) {
    this.startTimer()
  }

  private startTimer(): void {
    this.started = performance.now()
    this.timers.after(
      Math.max(0, this.remaining),
      () => this.controller.abort(new AppError('TIMEOUT', 'Feature installation timed out')),
      { unref: true }
    )
  }

  public beginDownload(report: (phase: 'downloading' | 'paused') => void): void {
    this.report = report
    report('downloading')
  }

  public endDownload(): void {
    this.report = undefined
  }

  public get paused(): boolean {
    return !!this.resume
  }

  public setPaused(paused: boolean): void {
    if (!this.report || this.signal.aborted || paused === this.paused) return
    if (paused) {
      this.timers.cancelAll()
      this.remaining -= performance.now() - this.started
      this.resume = Promise.withResolvers<void>()
    } else {
      this.startTimer()
      this.resume?.resolve()
      this.resume = undefined
    }
    this.report(paused ? 'paused' : 'downloading')
  }

  public async waitForResume(): Promise<void> {
    while (this.resume) await this.resume.promise
    this.signal.throwIfAborted()
  }

  public abort(): void {
    this.controller.abort()
    this.resume?.resolve()
    this.resume = undefined
  }

  public dispose(): void {
    this.timers.dispose()
  }
}
