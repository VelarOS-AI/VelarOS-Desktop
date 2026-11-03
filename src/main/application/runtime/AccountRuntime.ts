import { isEmpty, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { AccountIngress } from '../../domain/types/AccountTypes'
import { rejectedReasons } from '../../utils/async'

import type { SessionAccessApi } from './SessionAccess'

/** 组装层提供账户绑定的任务、入口与账户刷新。 */
export interface AccountRuntimeOptions {
  access: SessionAccessApi
  ingress: AccountIngress
  /** 同步发出取消信号，返回任务真正收尾的回执。 */
  interrupt: ReadonlyArray<() => void | Promise<void>>
  refreshSession(): Promise<unknown>
  onAccountReady(): void
  onError?: (error: unknown) => void
}

/** 与窗口独立的账户运行期；退出永久停止该实例。 */
export interface AccountRuntimeApi {
  start(): Promise<void>
  waitForIdle(): Promise<void>
  dispose(): void
  disposeAsync(): Promise<void>
}

class AccountRuntime implements AccountRuntimeApi {
  private readonly log = Log.tag('AccountRuntime')
  private readonly timers = new TimerScope({ name: 'AccountRuntime.heartbeat' })
  private startup?: Promise<void>
  private shutdown?: Promise<void>
  private stopped = false
  private unsubscribe?: () => void
  private ingressReady = false
  private transition: Promise<void> = Promise.resolve()
  private refreshing?: Promise<void>

  public constructor(private readonly options: AccountRuntimeOptions) {}

  public start(): Promise<void> {
    if (this.stopped) return this.shutdown ?? Promise.resolve()
    this.startup ??= Promise.resolve().then(async () => {
      if (this.stopped) return
      const unsubscribe = this.options.access.subscribe((authenticated, revision) =>
        this.scheduleTransition(authenticated, revision)
      )
      if (this.stopped) unsubscribe()
      else this.unsubscribe = unsubscribe
      await this.waitForIdle()
      if (this.stopped) return
      this.timers.every(60_000, () => {
        void this.refreshSession()
      })
      // 初次核验保持后台进行，不阻塞主窗口；未登录也允许更新服务检查公开版本。
      void this.refreshSession().then(() => {
        if (!this.stopped) this.notifyAccountReady()
      })
    })
    return this.startup
  }

  public waitForIdle(): Promise<void> {
    return this.transition
  }

  public dispose(): void {
    void this.disposeAsync().catch((error) => this.report(error))
  }

  public disposeAsync(): Promise<void> {
    if (this.shutdown) return this.shutdown
    // 在任何宿主回调前关准入并登记回执，所有退出入口等待同一轮清理。
    const receipt = Promise.withResolvers<void>()
    this.shutdown = receipt.promise
    this.stopped = true
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.timers.dispose()
    const lock = this.interruptWork()
    const pending = Promise.allSettled([lock, this.transition, this.refreshing])
    void pending
      .then(async (results) => {
        const failures = results.flatMap((result) =>
          result.status === 'rejected' ? [result.reason] : []
        )
        try {
          await this.options.ingress.stop()
          // @arch-guard:suspend code-style/require-error-logging 理由：入口停止失败收进 failures，与其余收尾失败一起以 AggregateError 拒绝关闭回执。
        } catch (error) {
          failures.push(error)
        }
        if (!isEmpty(failures))
          throw new AggregateError(failures, 'Account runtime shutdown failed.')
      })
      .then(receipt.resolve, receipt.reject)
    return this.shutdown
  }

  private scheduleTransition(authenticated: boolean, revision: number): Promise<void> {
    // 注销立即取消工作；不能排在尚未完成的 Hook 启动或上一次登录之后。
    const lock = authenticated ? Promise.resolve() : this.interruptWork()
    const locked = lock.catch((error) => this.report(error))
    this.transition = this.transition
      .then(async () => {
        await locked
        if (this.stopped || revision !== this.options.access.revision) return
        if (!this.ingressReady) {
          await this.options.ingress.start()
          this.ingressReady = true
        }
        if (this.stopped || revision !== this.options.access.revision) return
        if (authenticated) {
          this.notifyAccountReady()
        }
      })
      .catch((error) => this.report(error))
    return this.transition
  }

  private interruptWork(): Promise<void> {
    const operations = [
      () => this.options.ingress.revokeAuthenticatedConnections(),
      ...this.options.interrupt,
    ]
    const receipts: Array<Promise<void>> = []
    for (const operation of operations) {
      try {
        receipts.push(Promise.resolve(operation()))
      } catch (error) {
        receipts.push(Promise.reject(error))
      }
    }
    return Promise.allSettled(receipts).then((results) => {
      const failures = rejectedReasons(results)
      if (!isEmpty(failures))
        throw new AggregateError(failures, 'Account work interruption failed.')
    })
  }

  private refreshSession(): Promise<void> {
    if (this.stopped) return Promise.resolve()
    this.refreshing ??= Promise.resolve()
      .then(() => {
        if (!this.stopped) return this.options.refreshSession()
      })
      .then(
        () => undefined,
        (error) => {
          if (!(
            error instanceof AppError &&
            ['AUTH', 'DEVICE_REVOKED', 'SESSION_REPLACED'].includes(error.code)
          ))
            this.report(error)
        }
      )
      .finally(() => {
        this.refreshing = undefined
      })
    return this.refreshing
  }

  private notifyAccountReady(): void {
    if (this.stopped) return
    try {
      this.options.onAccountReady()
      // @arch-guard:suspend code-style/require-error-logging 理由：report 是本运行期统一的上报口，先 log.caught 再转给 onError 观察者。
    } catch (error) {
      this.report(error)
    }
  }

  private report(error: unknown): void {
    this.log.caught('Account runtime operation failed', error)
    try {
      this.options.onError?.(error)
    } catch (observerError) {
      this.log.caught('Account runtime error observer failed', observerError)
    }
  }
}

/** 创建窗口关闭后仍运行的账户任务协调器。 */
export function createAccountRuntime(options: AccountRuntimeOptions): AccountRuntimeApi {
  return new AccountRuntime(options)
}
