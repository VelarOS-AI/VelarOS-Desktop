import { randomUUID } from 'node:crypto'

import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

type WorkspaceCrewBrowserDriverKind = 'foreground' | 'external'

interface WorkspaceCrewBrowserActivityCoordinator {
  waitForUserIdle: (
    sessionId: string,
    abortSignal?: AbortSignal
  ) => Promise<{ waited: boolean; waitedMs: number }>
  withModelAction: <T>(sessionId: string, action: () => Promise<T>) => Promise<T>
}

interface WorkspaceCrewBrowserLeaseCoordinatorOptions {
  activityCoordinator?: WorkspaceCrewBrowserActivityCoordinator
  maxExternalDrivers?: number
  now?: () => number
  createLeaseId?: () => string
  createYieldRequestId?: () => string
  createCapabilityHandle?: (leaseId: string) => string
}

interface WorkspaceCrewBrowserLeaseRequest {
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  driverKind: WorkspaceCrewBrowserDriverKind
  background: boolean
  waitForUserIdle?: boolean
  needsCookieCapability?: boolean
  abortSignal?: AbortSignal
}

interface WorkspaceCrewBrowserYieldRequestInput {
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  reason: string
}

interface WorkspaceCrewBrowserYieldRequest {
  requestId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  reason: string
  requestedAt: number
}

interface WorkspaceCrewBrowserLeaseSnapshot {
  leaseId: string
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: string
  driverKind: WorkspaceCrewBrowserDriverKind
  background: boolean
  acquiredAt: number
  capabilityHandle: Nullable<string>
}

interface WorkspaceCrewBrowserLeaseHandle extends WorkspaceCrewBrowserLeaseSnapshot {
  release: () => void
  runWithModelAction: <T>(action: () => Promise<T>) => Promise<T>
}

interface WorkspaceCrewBrowserLeaseCoordinatorSnapshot {
  foregroundLease: Nullable<WorkspaceCrewBrowserLeaseSnapshot>
  externalLeaseCount: number
  externalLeases: WorkspaceCrewBrowserLeaseSnapshot[]
  foregroundYieldRequests: WorkspaceCrewBrowserYieldRequest[]
}

const DefaultMaxExternalDrivers = 2

class WorkspaceCrewBrowserLeaseCoordinator {
  private readonly activityCoordinator: Nullable<WorkspaceCrewBrowserActivityCoordinator>
  private readonly maxExternalDrivers: number
  private readonly now: () => number
  private readonly createLeaseId: () => string
  private readonly createYieldRequestId: () => string
  private readonly createCapabilityHandle: (leaseId: string) => string
  private foregroundLeaseId: Nullable<string> = null
  private readonly leases = new Map<string, WorkspaceCrewBrowserLeaseSnapshot>()
  private readonly foregroundYieldRequests: WorkspaceCrewBrowserYieldRequest[] = []

  constructor(options: WorkspaceCrewBrowserLeaseCoordinatorOptions = {}) {
    this.activityCoordinator = toNullable(options.activityCoordinator)
    this.maxExternalDrivers = options.maxExternalDrivers ?? DefaultMaxExternalDrivers
    this.now = options.now ?? Date.now
    this.createLeaseId = options.createLeaseId ?? (() => `browser-lease-${randomUUID()}`)
    this.createYieldRequestId =
      options.createYieldRequestId ?? (() => `browser-yield-${randomUUID()}`)
    this.createCapabilityHandle =
      options.createCapabilityHandle ?? ((leaseId) => `browser-capability:${leaseId}`)
  }

  public async acquireBrowserLease(
    request: WorkspaceCrewBrowserLeaseRequest
  ): Promise<WorkspaceCrewBrowserLeaseHandle> {
    if (request.driverKind === 'foreground') return this.acquireForegroundLease(request)
    return this.acquireExternalLease(request)
  }

  public requestForegroundYield(
    input: WorkspaceCrewBrowserYieldRequestInput
  ): WorkspaceCrewBrowserYieldRequest {
    const request: WorkspaceCrewBrowserYieldRequest = {
      requestId: this.createYieldRequestId(),
      parentCrewSessionId: input.parentCrewSessionId,
      instanceId: input.instanceId,
      laneSourceSessionId: input.laneSourceSessionId,
      reason: input.reason,
      requestedAt: this.now(),
    }
    this.foregroundYieldRequests.push(request)
    return request
  }

  public buildSnapshot(): WorkspaceCrewBrowserLeaseCoordinatorSnapshot {
    const externalLeases = [...this.leases.values()].filter(
      (lease) => lease.driverKind === 'external'
    )
    return {
      foregroundLease: this.foregroundLeaseId
        ? toNullable(this.leases.get(this.foregroundLeaseId))
        : null,
      externalLeaseCount: externalLeases.length,
      externalLeases,
      foregroundYieldRequests: [...this.foregroundYieldRequests],
    }
  }

  private async acquireForegroundLease(
    request: WorkspaceCrewBrowserLeaseRequest
  ): Promise<WorkspaceCrewBrowserLeaseHandle> {
    if (request.background) {
      throw new AppError('CONFLICT', '后台 browser 任务不能抢前台 WebView。')
    }
    if (this.foregroundLeaseId) {
      throw new AppError('CONFLICT', '前台 browser WebView 已被另一个 crew lane 占用。')
    }

    if (request.waitForUserIdle) {
      await this.activityCoordinator?.waitForUserIdle(
        request.parentCrewSessionId,
        request.abortSignal
      )
    }

    const lease = this.createLeaseSnapshot(request)
    this.foregroundLeaseId = lease.leaseId
    this.leases.set(lease.leaseId, lease)
    return this.createLeaseHandle(lease)
  }

  private acquireExternalLease(
    request: WorkspaceCrewBrowserLeaseRequest
  ): WorkspaceCrewBrowserLeaseHandle {
    const externalLeaseCount = [...this.leases.values()].filter(
      (lease) => lease.driverKind === 'external'
    ).length
    if (externalLeaseCount >= this.maxExternalDrivers) {
      throw new AppError('CONFLICT', 'Crew external browser pool is exhausted.')
    }

    const lease = this.createLeaseSnapshot(request)
    this.leases.set(lease.leaseId, lease)
    return this.createLeaseHandle(lease)
  }

  private createLeaseSnapshot(
    request: WorkspaceCrewBrowserLeaseRequest
  ): WorkspaceCrewBrowserLeaseSnapshot {
    const leaseId = this.createLeaseId()
    return {
      leaseId,
      parentCrewSessionId: request.parentCrewSessionId,
      instanceId: request.instanceId,
      laneSourceSessionId: request.laneSourceSessionId,
      driverKind: request.driverKind,
      background: request.background,
      acquiredAt: this.now(),
      capabilityHandle: request.needsCookieCapability
        ? this.createCapabilityHandle(leaseId)
        : null,
    }
  }

  private createLeaseHandle(
    snapshot: WorkspaceCrewBrowserLeaseSnapshot
  ): WorkspaceCrewBrowserLeaseHandle {
    return {
      ...snapshot,
      release: () => {
        this.leases.delete(snapshot.leaseId)
        if (this.foregroundLeaseId === snapshot.leaseId) this.foregroundLeaseId = null
      },
      runWithModelAction: async (action) => {
        if (!this.activityCoordinator) return action()
        return this.activityCoordinator.withModelAction(
          snapshot.parentCrewSessionId,
          action
        )
      },
    }
  }
}

export { WorkspaceCrewBrowserLeaseCoordinator }
export type {
  WorkspaceCrewBrowserActivityCoordinator,
  WorkspaceCrewBrowserDriverKind,
  WorkspaceCrewBrowserLeaseCoordinatorOptions,
  WorkspaceCrewBrowserLeaseCoordinatorSnapshot,
  WorkspaceCrewBrowserLeaseHandle,
  WorkspaceCrewBrowserLeaseRequest,
  WorkspaceCrewBrowserLeaseSnapshot,
  WorkspaceCrewBrowserYieldRequest,
  WorkspaceCrewBrowserYieldRequestInput,
}
