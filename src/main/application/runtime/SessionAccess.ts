import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { SessionAccessListener, SessionLease } from '../../domain/types/AccountTypes'

/** 主进程所有执行入口共享的账户准入与登录代次。 */
export interface SessionAccessApi {
  readonly authenticated: boolean
  readonly revision: number
  assertAuthenticated(): void
  createLease(): SessionLease
  /** 本机执行无需登录，但不能跨越后续登录或退出的代次。 */
  createExecutionLease(): SessionLease
  setAuthenticated(authenticated: boolean): void
  /** 等待已触发的所有订阅回执，包含等待期间发生的状态变化。 */
  waitForTransition(): Promise<void>
  subscribe(listener: SessionAccessListener): () => void
}

class SessionAccess implements SessionAccessApi {
  private readonly log = Log.tag('SessionAccess')
  private readonly listeners = new Set<SessionAccessListener>()
  private readonly transitions = new Set<Promise<void>>()
  private active = false
  private generation = 0

  public get authenticated(): boolean {
    return this.active
  }

  public get revision(): number {
    return this.generation
  }

  public assertAuthenticated(): void {
    if (!this.active) throw new AppError('AUTH', '请先登录 VelarOS。')
  }

  public createLease(): SessionLease {
    this.assertAuthenticated()
    return this.createExecutionLease()
  }

  public createExecutionLease(): SessionLease {
    const revision = this.generation
    return Object.freeze({
      assertCurrent: (): void => {
        if (revision !== this.generation)
          throw new AppError('AUTH', 'VelarOS 登录状态已失效，请重新登录。')
      },
    })
  }

  public setAuthenticated(authenticated: boolean): void {
    if (authenticated === this.active) return
    this.active = authenticated
    this.generation += 1
    const revision = this.generation
    // 固定本次订阅集合，监听器内部新增订阅不重复接收同一次通知。
    for (const listener of [...this.listeners]) this.notify(listener, authenticated, revision)
  }

  public async waitForTransition(): Promise<void> {
    while (this.transitions.size) await Promise.allSettled([...this.transitions])
  }

  public subscribe(listener: SessionAccessListener): () => void {
    this.listeners.add(listener)
    this.notify(listener, this.active, this.generation)
    return () => this.listeners.delete(listener)
  }

  private notify(listener: SessionAccessListener, authenticated: boolean, revision: number): void {
    // 先登记回执，再调用监听器，重入时也能看到正在进行的资源回收。
    const receipt = Promise.withResolvers<void>()
    this.transitions.add(receipt.promise)
    try {
      Promise.resolve(listener(authenticated, revision)).then(receipt.resolve, receipt.reject)
    } catch (error) {
      receipt.reject(error)
    }
    void receipt.promise.then(
      () => this.transitions.delete(receipt.promise),
      (error) => {
        this.transitions.delete(receipt.promise)
        this.log.caught('Account session listener failed', error)
      }
    )
  }
}

/** 创建独立的账户准入；生产进程使用同一个实例。 */
export function createSessionAccess(): SessionAccessApi {
  return new SessionAccess()
}

export const sessionAccess = createSessionAccess()
