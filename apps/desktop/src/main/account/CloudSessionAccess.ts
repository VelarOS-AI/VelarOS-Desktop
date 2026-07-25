import type { AuthGatePort } from '@velaros-ai/agent-runtime'
import { AppError } from '@velaros-ai/core/error'

type CloudSessionAccessListener = (authenticated: boolean) => void | Promise<void>

export interface CloudSessionLease {
  /**
   * 只有创建 lease 时的同一段已验证登录会话仍然有效才会通过。
   * 退出后即使重新登录，旧 lease 也不会被新会话复活。
   */
  assertCurrent(): void
}

/**
 * 主进程对“已由 Cloud 实时验证的登录会话”的唯一判定点。
 *
 * 本地存在 refresh token 不等于会话有效；只有账户快照成功返回后才会开启能力，
 * 退出、401 或 refresh token 失效会立即关闭能力。
 */
export class CloudSessionAccess implements AuthGatePort {
  readonly #listeners = new Set<CloudSessionAccessListener>()
  #authenticated = false
  #revision = 0
  #listenerTransition: Promise<void> = Promise.resolve()

  public get authenticated(): boolean {
    return this.#authenticated
  }

  public assertAuthenticated(): void {
    if (!this.#authenticated) {
      throw new AppError('AUTH', '请先登录 VelarOS。')
    }
  }

  /** 为一次跨异步边界的操作签发绑定当前登录代次的能力票据。 */
  public createLease(): CloudSessionLease {
    this.assertAuthenticated()
    const revision = this.#revision
    return Object.freeze({
      assertCurrent: (): void => {
        if (!this.#authenticated || revision !== this.#revision) {
          throw new AppError('AUTH', 'VelarOS 登录状态已失效，请重新登录。')
        }
      },
    })
  }

  public setAuthenticated(authenticated: boolean): void {
    if (authenticated === this.#authenticated) return
    this.#authenticated = authenticated
    this.#revision += 1
    const transitions: Array<Promise<void>> = []
    for (const listener of this.#listeners) {
      try {
        transitions.push(Promise.resolve(listener(authenticated)))
      } catch (error) {
        transitions.push(Promise.reject(error))
      }
    }
    this.#listenerTransition = Promise.allSettled(transitions).then(() => undefined)
  }

  /** 等待当前认证变更触发的安全锁定与资源回收完成。 */
  public waitForTransition(): Promise<void> {
    return this.#listenerTransition
  }

  public subscribe(listener: CloudSessionAccessListener): () => void {
    this.#listeners.add(listener)
    let transition: Promise<void>
    try {
      transition = Promise.resolve(listener(this.#authenticated))
    } catch (error) {
      transition = Promise.reject(error)
    }
    this.#listenerTransition = Promise.allSettled([transition]).then(() => undefined)
    return () => this.#listeners.delete(listener)
  }
}

/** Main 进程内所有 agent 入口共享同一个已验证会话判定。 */
export const cloudSessionAccess = new CloudSessionAccess()
