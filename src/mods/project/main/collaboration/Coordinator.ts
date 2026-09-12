import { randomUUID } from 'node:crypto'
import { relative, resolve } from 'node:path'

import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { storageRealpathSync } from '../../../../main/storage/core/FileSystem'

import type {
  CollaborationAcquireBatchResult,
  CollaborationAcquireBlocked,
  CollaborationAcquireResult,
  CollaborationActiveActorRequest,
  CollaborationActorHandle,
  CollaborationActorInput,
  CollaborationActorSnapshot,
  CollaborationLeaseHandle,
  CollaborationLeaseRequest,
  CollaborationLeaseSnapshot,
  CollaborationPromptHintRequest,
  CollaborationResourceKind,
  CollaborationSnapshot,
} from './Types'

const GitHeadKinds = new Set<CollaborationResourceKind>(['git-head', 'git-history'])
const LeaseResourceOrder: Record<CollaborationResourceKind, number> = {
  'git-head': 10,
  'git-history': 20,
  worktree: 30,
  'project-mutate': 40,
  'git-index': 50,
  'path-write': 60,
  'external-path': 70,
}
const BroadMutationKinds = new Set<CollaborationResourceKind>([
  'project-mutate',
  'worktree',
  'git-head',
  'git-history',
])
const log = Log.tag('WorkspaceCollaborationCoordinator')

function normalizeRootPath(rootPath: string): string {
  const resolved = resolve(rootPath)
  try {
    return storageRealpathSync(resolved)
  } catch (error) {
    log.debug('realpath normalization failed; using resolved path', {
      path: resolved,
      error: String(error),
    })
    return resolved
  }
}

function normalizeLeasePaths(rootPath: string, paths: readonly string[] | undefined): string[] {
  if (!paths?.length) return []
  return [
    ...new Set(
      paths.map((path) => {
        const resolved = resolve(rootPath, path)
        try {
          return storageRealpathSync(resolved)
        } catch (error) {
          log.debug('lease path realpath normalization failed; using resolved path', {
            path: resolved,
            error: String(error),
          })
          return resolved
        }
      })
    ),
  ]
}

function areSameRoot(first: string, second: string): boolean {
  return normalizeRootPath(first) === normalizeRootPath(second)
}

function pathContains(parent: string, child: string): boolean {
  const normalizedParent = resolve(parent)
  const normalizedChild = resolve(child)
  if (normalizedParent === normalizedChild) return true

  const rel = relative(normalizedParent, normalizedChild)
  return !!rel && !rel.startsWith('..') && !rel.startsWith('/')
}

function pathSetsOverlap(firstPaths: readonly string[], secondPaths: readonly string[]): boolean {
  if (!firstPaths.length || !secondPaths.length) return true

  return firstPaths.some((firstPath) =>
    secondPaths.some(
      (secondPath) => pathContains(firstPath, secondPath) || pathContains(secondPath, firstPath)
    )
  )
}

function compact(value: Nullable<string> | undefined): Nullable<string> {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function hasOwnProperty(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key)
}

function toRelativeDisplayPath(rootPath: string, path: string): string {
  const rel = relative(rootPath, path)
  return rel && !rel.startsWith('..') ? rel : path
}

class WorkspaceCollaborationCoordinator {
  private readonly actors = new Map<string, CollaborationActorSnapshot>()
  private readonly leases = new Map<string, CollaborationLeaseSnapshot>()

  public registerActor(input: CollaborationActorInput): CollaborationActorHandle {
    const actorId = compact(input.actorId) ?? `actor-${randomUUID()}`
    const now = Date.now()
    // 主 Agent 由 Platform 登记，只带执行资源 id：不认它，主 Agent 就没有根，「运行中不许撤销 / 恢复
    // 它的改动」这道闸永远拦不住。
    const rootPath = compact(input.rootPath) ?? compact(input.resourceId)
    this.actors.set(actorId, {
      actorId,
      kind: input.kind,
      rootPath: rootPath ? normalizeRootPath(rootPath) : null,
      sessionId: compact(input.sessionId),
      executionId: compact(input.executionId),
      threadId: compact(input.threadId),
      model: compact(input.model),
      role: compact(input.role),
      summary: compact(input.summary),
      status: input.status ?? 'active',
      startedAt: now,
      updatedAt: now,
    })

    return {
      actorId,
      update: (nextInput) => this.updateActor(actorId, nextInput),
      complete: () => this.completeActor(actorId),
    }
  }

  public updateActor(
    actorId: string,
    input: Partial<Omit<CollaborationActorInput, 'actorId'>>
  ): void {
    const existing = this.actors.get(actorId)
    if (!existing) return

    this.actors.set(actorId, {
      ...existing,
      kind: input.kind ?? existing.kind,
      rootPath: input.rootPath ? normalizeRootPath(input.rootPath) : existing.rootPath,
      sessionId: hasOwnProperty(input, 'sessionId') ? compact(input.sessionId) : existing.sessionId,
      executionId: hasOwnProperty(input, 'executionId')
        ? compact(input.executionId)
        : existing.executionId,
      threadId: hasOwnProperty(input, 'threadId') ? compact(input.threadId) : existing.threadId,
      model: hasOwnProperty(input, 'model') ? compact(input.model) : existing.model,
      role: hasOwnProperty(input, 'role') ? compact(input.role) : existing.role,
      summary: hasOwnProperty(input, 'summary') ? compact(input.summary) : existing.summary,
      status: input.status ?? existing.status,
      updatedAt: Date.now(),
    })
  }

  public completeActor(actorId: string): void {
    this.actors.delete(actorId)
    for (const lease of this.leases.values()) {
      if (lease.actorId === actorId) this.leases.delete(lease.leaseId)
    }
  }

  public tryAcquireLease(request: CollaborationLeaseRequest): CollaborationAcquireResult {
    const normalizedRequest = this.normalizeRequest(request)
    const blockingLeases = this.findBlockingLeases(normalizedRequest)
    if (!isEmpty(blockingLeases)) return this.buildBlockedResult(normalizedRequest, blockingLeases)

    const leaseId = `lease-${randomUUID()}`
    const snapshot: CollaborationLeaseSnapshot = {
      leaseId,
      actorId: normalizedRequest.actorId,
      rootPath: normalizedRequest.rootPath,
      resourceKind: normalizedRequest.resourceKind,
      operation: normalizedRequest.operation,
      mode: normalizedRequest.mode ?? 'exclusive',
      paths: normalizedRequest.paths ?? [],
      acquiredAt: Date.now(),
      metadata: normalizedRequest.metadata ?? {},
    }
    this.leases.set(leaseId, snapshot)

    return {
      ok: true,
      lease: this.createLeaseHandle(leaseId),
    }
  }

  public planLeaseOrder(
    requests: readonly CollaborationLeaseRequest[]
  ): CollaborationLeaseRequest[] {
    return requests
      .map((request) => this.normalizeRequest(request))
      .sort((first, second) => this.compareLeaseRequests(first, second))
  }

  public acquireLeaseBatch(
    requests: readonly CollaborationLeaseRequest[]
  ): CollaborationAcquireBatchResult {
    const leases: CollaborationLeaseHandle[] = []

    for (const request of this.planLeaseOrder(requests)) {
      const acquired = this.tryAcquireLease(request)
      if (!acquired.ok) {
        this.releaseLeaseHandles(leases)
        return acquired
      }

      leases.push(acquired.lease)
    }

    return this.createLeaseBatchHandle(leases)
  }

  public async withLease<T>(
    request: CollaborationLeaseRequest,
    action: () => T | Promise<T>
  ): Promise<T> {
    const acquired = this.tryAcquireLease(request)
    if (!acquired.ok) throw this.createConflictError(acquired)

    try {
      return await action()
    } finally {
      acquired.lease.release()
    }
  }

  public async withLeaseBatch<T>(
    requests: readonly CollaborationLeaseRequest[],
    action: () => T | Promise<T>
  ): Promise<T> {
    const acquired = this.acquireLeaseBatch(requests)
    if (!acquired.ok) throw this.createConflictError(acquired)

    try {
      return await action()
    } finally {
      acquired.release()
    }
  }

  public assertCanAcquireLease(request: CollaborationLeaseRequest): void {
    const acquired = this.tryAcquireLease(request)
    if (!acquired.ok) throw this.createConflictError(acquired)

    acquired.lease.release()
  }

  public assertNoActiveActors(request: CollaborationActiveActorRequest): void {
    const blockingActors = this.findBlockingActors(request)
    if (!isEmpty(blockingActors)) {
      throw new AppError('CONFLICT', this.buildActorBlockedReason(request, blockingActors))
    }
  }

  public getSnapshot(rootPath?: LooseOptional<string>): CollaborationSnapshot {
    const normalizedRoot = rootPath ? normalizeRootPath(rootPath) : null
    return {
      rootPath: normalizedRoot,
      actors: [...this.actors.values()].filter(
        (actor) => !normalizedRoot || actor.rootPath === normalizedRoot
      ),
      leases: [...this.leases.values()].filter(
        (lease) => !normalizedRoot || lease.rootPath === normalizedRoot
      ),
    }
  }

  public buildPromptHint(request: CollaborationPromptHintRequest): Nullable<string> {
    const rootPath = normalizeRootPath(request.rootPath)
    const snapshot = this.getSnapshot(rootPath)
    const actors = snapshot.actors.filter((actor) => actor.actorId !== request.requesterActorId)
    if (isEmpty(actors) && isEmpty(snapshot.leases)) return null

    const lines = ['协作状态：']
    for (const actor of actors.slice(0, 5)) {
      const model = actor.model ? `/${actor.model}` : ''
      const role = actor.role ? `/${actor.role}` : ''
      const summary = actor.summary ? `：${actor.summary}` : ''
      lines.push(`- 活跃执行者 ${actor.actorId} (${actor.kind}${model}${role})${summary}`)
    }

    for (const lease of snapshot.leases.slice(0, 5)) {
      const paths = lease.paths
        .slice(0, 3)
        .map((path) => toRelativeDisplayPath(rootPath, path))
        .join(', ')
      const pathSuffix = paths ? ` [${paths}]` : ''
      lines.push(
        `- 活跃租约 ${lease.actorId}: ${lease.resourceKind} ${lease.operation}${pathSuffix}`
      )
    }

    if (snapshot.leases.some((lease) => lease.mode === 'exclusive')) {
      lines.push('- 存在活跃协作租约时，不要执行 git switch/checkout/reset/discard。')
    }

    return lines.join('\n')
  }

  private normalizeRequest(request: CollaborationLeaseRequest): CollaborationLeaseRequest {
    const rootPath = normalizeRootPath(request.rootPath)
    return {
      ...request,
      rootPath,
      mode: request.mode ?? 'exclusive',
      operation: request.operation.trim() || request.resourceKind,
      paths: normalizeLeasePaths(rootPath, request.paths),
    }
  }

  private compareLeaseRequests(
    first: CollaborationLeaseRequest,
    second: CollaborationLeaseRequest
  ): number {
    return (
      LeaseResourceOrder[first.resourceKind] - LeaseResourceOrder[second.resourceKind] ||
      first.rootPath.localeCompare(second.rootPath) ||
      first.resourceKind.localeCompare(second.resourceKind) ||
      first.operation.localeCompare(second.operation) ||
      (first.paths ?? []).join('\0').localeCompare((second.paths ?? []).join('\0')) ||
      first.actorId.localeCompare(second.actorId)
    )
  }

  private findBlockingLeases(request: CollaborationLeaseRequest): CollaborationLeaseSnapshot[] {
    if (request.mode === 'shared-read' || request.mode === 'intent') return []

    return [...this.leases.values()].filter((lease) => this.leasesConflict(request, lease))
  }

  private findBlockingActors(
    request: CollaborationActiveActorRequest
  ): CollaborationActorSnapshot[] {
    const rootPath = normalizeRootPath(request.rootPath)
    const requesterActorId = compact(request.requesterActorId)
    const sessionId = compact(request.sessionId)
    const kinds = request.kinds?.length ? new Set(request.kinds) : null

    return [...this.actors.values()].filter((actor) => {
      if (!actor.rootPath || !areSameRoot(rootPath, actor.rootPath)) return false
      if (requesterActorId && actor.actorId === requesterActorId) return false
      if (sessionId && actor.sessionId !== sessionId) return false
      if (kinds && !kinds.has(actor.kind)) return false
      return actor.status !== 'completed' && actor.status !== 'stale'
    })
  }

  private leasesConflict(
    request: CollaborationLeaseRequest,
    existing: CollaborationLeaseSnapshot
  ): boolean {
    if (!areSameRoot(request.rootPath, existing.rootPath)) return false
    if (request.actorId === existing.actorId) return false
    if (existing.mode === 'shared-read' || existing.mode === 'intent') return false

    const requestKind = request.resourceKind
    const existingKind = existing.resourceKind
    if (GitHeadKinds.has(requestKind) || GitHeadKinds.has(existingKind)) return true
    if (BroadMutationKinds.has(requestKind) || BroadMutationKinds.has(existingKind)) return true

    if (requestKind === 'git-index' || existingKind === 'git-index')
      return requestKind !== 'external-path' && existingKind !== 'external-path'

    return pathSetsOverlap(request.paths ?? [], existing.paths)
  }

  private buildBlockedResult(
    request: CollaborationLeaseRequest,
    blockingLeases: CollaborationLeaseSnapshot[]
  ): CollaborationAcquireBlocked {
    return {
      ok: false,
      code: 'COLLABORATION_CONFLICT',
      reason: this.buildBlockedReason(request, blockingLeases),
      blockingLeases,
    }
  }

  private buildBlockedReason(
    request: CollaborationLeaseRequest,
    blockingLeases: readonly CollaborationLeaseSnapshot[]
  ): string {
    const blockers = blockingLeases
      .map((lease) => {
        const actor = this.actors.get(lease.actorId)
        const actorSummary = actor?.summary ? `：${actor.summary}` : ''
        return `${lease.actorId} 持有 ${lease.resourceKind}(${lease.operation})${actorSummary}`
      })
      .join('；')
    return `协作冲突：无法执行 ${request.operation}，当前 ${blockers}。`
  }

  private buildActorBlockedReason(
    request: CollaborationActiveActorRequest,
    blockingActors: readonly CollaborationActorSnapshot[]
  ): string {
    const blockers = blockingActors
      .map((actor) => {
        const summary = actor.summary ? `：${actor.summary}` : ''
        return `${actor.actorId} 正在 ${actor.kind}(${actor.status})${summary}`
      })
      .join('；')
    return `协作冲突：无法执行 ${request.operation}，当前 ${blockers}。`
  }

  private createConflictError(blocked: CollaborationAcquireBlocked): AppError {
    return new AppError('CONFLICT', blocked.reason)
  }

  private createLeaseHandle(leaseId: string): CollaborationLeaseHandle {
    return {
      leaseId,
      release: () => {
        this.leases.delete(leaseId)
      },
      snapshot: () => {
        const lease = this.leases.get(leaseId)
        if (!lease) throw new AppError('VALIDATION', '协作租约已释放。')
        return lease
      },
    }
  }

  private createLeaseBatchHandle(
    leases: CollaborationLeaseHandle[]
  ): CollaborationAcquireBatchResult {
    let released = false
    return {
      ok: true,
      leases,
      release: () => {
        if (released) return
        released = true
        this.releaseLeaseHandles(leases)
      },
      snapshots: () => leases.map((lease) => lease.snapshot()),
    }
  }

  private releaseLeaseHandles(leases: readonly CollaborationLeaseHandle[]): void {
    for (let index = leases.length - 1; index >= 0; index -= 1) {
      leases[index]?.release()
    }
  }
}

export { WorkspaceCollaborationCoordinator }
