import { AppError } from '@velaros/core/error'

type CloudSessionAccessListener = (authenticated: boolean) => void

/**
 * 主进程对“已由 Cloud 实时验证的登录会话”的唯一判定点。
 *
 * 本地存在 refresh token 不等于会话有效；只有账户快照成功返回后才会开启能力，
 * 退出、401 或 refresh token 失效会立即关闭能力。
 */
export class CloudSessionAccess {
  readonly #listeners = new Set<CloudSessionAccessListener>()
  #authenticated = false

  public get authenticated(): boolean {
    return this.#authenticated
  }

  public assertAuthenticated(): void {
    if (!this.#authenticated) {
      throw new AppError('AUTH', '请先登录 VelarOS。')
    }
  }

  public setAuthenticated(authenticated: boolean): void {
    if (authenticated === this.#authenticated) return
    this.#authenticated = authenticated
    for (const listener of this.#listeners) listener(authenticated)
  }

  public subscribe(listener: CloudSessionAccessListener): () => void {
    this.#listeners.add(listener)
    listener(this.#authenticated)
    return () => this.#listeners.delete(listener)
  }
}

/** Main 进程内所有 agent 入口共享同一个已验证会话判定。 */
export const cloudSessionAccess = new CloudSessionAccess()
