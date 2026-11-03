import type { CloudAccountSnapshot, CloudPasswordSession } from '@velaros/ipc'

import { toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type {
  CloudAccountSessionInvalidatedReason,
  CloudAccountSessionLease,
  RevisionBoundRequest,
} from '../../domain/types/AccountTypes'

/** 一次登录代次的凭据、并发读取和持久化顺序；退出登录立即使旧请求失效。 */
export class CloudSessionState {
  public session: Nullable<CloudPasswordSession> = null
  public pendingInvalidation: Nullable<CloudAccountSessionInvalidatedReason> = null
  public storedLoadAllowed = true
  private generation = 0
  private mutationTail: Promise<void> = Promise.resolve()
  private storedLoad: Nullable<RevisionBoundRequest<Nullable<CloudPasswordSession>>> = null
  private snapshot: Nullable<RevisionBoundRequest<CloudAccountSnapshot>> = null
  private refresh: Nullable<RevisionBoundRequest<CloudPasswordSession>> = null

  public get revision(): number {
    return this.generation
  }

  public get pendingSnapshot(): Nullable<Promise<CloudAccountSnapshot>> {
    return toNullable(this.snapshot?.promise)
  }

  public beginLogout(): void {
    this.generation += 1
    this.pendingInvalidation = null
    this.session = null
    this.storedLoadAllowed = false
  }

  public beginLogin(): number {
    this.pendingInvalidation = null
    return ++this.generation
  }

  public waitForMutation(): Promise<void> {
    return this.mutationTail
  }

  public mutateStored<T>(mutation: () => Promise<T>): Promise<T> {
    const operation = this.mutationTail.then(mutation)
    this.mutationTail = operation.then(
      () => undefined,
      () => undefined
    )
    return operation
  }

  public loadStored(
    revision: number,
    load: () => Promise<Nullable<CloudPasswordSession>>
  ): Promise<Nullable<CloudPasswordSession>> {
    if (!this.storedLoadAllowed) return Promise.resolve(null)
    if (this.storedLoad?.revision === revision) return this.storedLoad.promise
    const operation = load()
    const shared = operation.finally(() => {
      if (this.storedLoad?.promise === shared) this.storedLoad = null
    })
    this.storedLoad = { revision, promise: shared }
    return shared
  }

  public shareSnapshot(
    load: (revision: number) => Promise<CloudAccountSnapshot>
  ): Promise<CloudAccountSnapshot> {
    const revision = this.generation
    if (this.snapshot?.revision === revision) return this.snapshot.promise
    const operation = load(revision)
    const shared = operation.finally(() => {
      if (this.snapshot?.promise === shared) this.snapshot = null
    })
    this.snapshot = { revision, promise: shared }
    return shared
  }

  public async shareRefresh(
    refresh: (revision: number) => Promise<CloudPasswordSession>
  ): Promise<CloudPasswordSession> {
    const revision = this.generation
    if (this.refresh?.revision === revision) return this.refresh.promise
    const operation = refresh(revision)
    this.refresh = { revision, promise: operation }
    try {
      return await operation
    } finally {
      if (this.refresh?.promise === operation) this.refresh = null
    }
  }

  public assertRevision(revision: number): void {
    if (revision !== this.generation)
      throw new AppError('STALE_SESSION', '登录状态已被更新，忽略旧会话结果。')
  }

  public assertLease(lease: CloudAccountSessionLease): void {
    if (
      lease.revision !== this.generation ||
      lease.session.accessToken !== this.session?.accessToken
    )
      throw new AppError('STALE_SESSION', '账户请求使用的登录状态已被替换。')
  }
}
