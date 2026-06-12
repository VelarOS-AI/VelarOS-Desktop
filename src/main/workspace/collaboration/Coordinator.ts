import { randomUUID } from 'node:crypto'
import { relative, resolve } from 'node:path'

import { AppError } from '@velaros/core/error'

import { storageRealpathSync } from '../../storage/core/FileSystem'

import type {
  CollaborationAcquireBlocked,
  CollaborationAcquireResult,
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
const BroadMutationKinds = new Set<CollaborationResourceKind>([
  'workspace-mutate',
  'worktree',
  'git-head',
  'git-history',
])

function normalizeRootPath(rootPath: string): string {
  const resolved = resolve(rootPath)
  try {
    return storageRealpathSync(resolved)
  } catch {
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
        } catch {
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
    this.actors.set(actorId, {
      actorId,
      kind: input.kind,
      rootPath: input.rootPath ? normalizeRootPath(input.rootPath) : null,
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
      sessionId: input.sessionId === undefined ? existing.sessionId : compact(input.sessionId),
      executionId:
        input.executionId === undefined ? existing.executionId : compact(input.executionId),
      threadId: input.threadId === undefined ? existing.threadId : compact(input.threadId),
      model: input.model === undefined ? existing.model : compact(input.model),
      role: input.role === undefined ? existing.role : compact(input.role),
      summary: input.summary === undefined ? existing.summary : compact(input.summary),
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
    if (blockingLeases.length) return this.buildBlockedResult(normalizedRequest, blockingLeases)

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

  public assertCanAcquireLease(request: CollaborationLeaseRequest): void {
    const acquired = this.tryAcquireLease(request)
    if (!acquired.ok) throw this.createConflictError(acquired)

    acquired.lease.release()
  }

  public getSnapshot(rootPath?: Nullable<string>): CollaborationSnapshot {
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
    if (!actors.length && !snapshot.leases.length) return null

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

  private findBlockingLeases(request: CollaborationLeaseRequest): CollaborationLeaseSnapshot[] {
    if (request.mode === 'shared-read' || request.mode === 'intent') return []

    return [...this.leases.values()].filter((lease) => this.leasesConflict(request, lease))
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

    if (requestKind === 'git-index' || existingKind === 'git-index') return requestKind !== 'external-path' && existingKind !== 'external-path'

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
}

export { WorkspaceCollaborationCoordinator }
