import {
  CorrelationFutureStore,
  createWorkspaceEnvelopeResult,
  type WorkspaceCorrelationFutureRecord,
} from './correlation-store'
import { buildCrewDebugSnapshot } from './debug-projection'
import {
  isTerminalWorkspaceEnvelopeStatus,
  mapWorkspaceEnvelopeStatusToExecutionTaskStatus,
} from './envelope-status'
import { type WorkspaceInstanceRegistry } from './instance-registry'
import { PriorityMailbox } from './priority-mailbox'
import type {
  CrewDebugSnapshot,
  WorkspaceCrewDebugEvent,
  WorkspaceCrewDebugScope,
  WorkspaceCrewPresenceSnapshot,
  WorkspaceEnvelope,
  WorkspaceEnvelopeResult,
  WorkspaceInstance,
} from './types'
import {
  WorkspaceEnvelopeStatus,
  WorkspaceInstanceStatus,
  WorkspaceRunStatus,
} from './types'

type WorkspaceCrewBrokerSubmitResult =
  | {
      kind: 'accepted'
      envelope: WorkspaceEnvelope
      result: WorkspaceEnvelopeResult
      future: Nullable<WorkspaceCorrelationFutureRecord>
    }
  | {
      kind: 'duplicate'
      envelope: WorkspaceEnvelope
      existingEnvelopeId: string
      result: WorkspaceEnvelopeResult
      future: Nullable<WorkspaceCorrelationFutureRecord>
    }
  | {
      kind: 'rejected'
      envelope: WorkspaceEnvelope
      result: WorkspaceEnvelopeResult
    }

type WorkspaceCrewBrokerStartResult =
  | {
      kind: 'started'
      envelope: WorkspaceEnvelope
      result: WorkspaceEnvelopeResult
      future: Nullable<WorkspaceCorrelationFutureRecord>
    }
  | {
      kind: 'empty'
    }
  | {
      kind: 'busy'
    }

type WorkspaceCrewDebugEventListener = (event: WorkspaceCrewDebugEvent) => void

interface WorkspaceCrewBrokerOptions {
  registry: WorkspaceInstanceRegistry
  mailbox?: PriorityMailbox
  futures?: CorrelationFutureStore
  now?: () => number
  minDeadlineMs?: number
  maxQueryDeadlineMs?: number
  maxCausationDepth?: number
  maxRunningInstancesPerSession?: number
  maxWorkersPerInstance?: number
  maxReadonlyWorkersPerInstance?: number
  maxWriteWorkersPerInstance?: number
  onDebugEvent?: WorkspaceCrewDebugEventListener
}

type WorkspaceWorkerBudgetKind = 'readonly' | 'write' | 'control'
type WorkspaceRunningWorkerCounts = Record<WorkspaceWorkerBudgetKind, number>

interface WorkspaceCrewDebugEventInput {
  parentCrewSessionId: string
  instanceId: string
  laneSourceSessionId: Nullable<string>
  runId: Nullable<string>
  envelopeId: Nullable<string>
  correlationId: Nullable<string>
  causationChain: string[]
  kind: string
  payload: Record<string, unknown>
}

interface WorkspaceCrewDebugSnapshotOptions {
  idleSuspendPendingCount?: number
}

interface WorkspaceEnvelopeValidationFailure {
  code: string
  message: string
}

const DefaultMinDeadlineMs = 1
const DefaultMaxQueryDeadlineMs = 30_000
const DefaultMaxCausationDepth = 8
const DefaultMaxRunningInstancesPerSession = 2
const DefaultMaxReadonlyWorkersPerInstance = 8
const DefaultMaxWriteWorkersPerInstance = 2

class WorkspaceCrewBroker {
  private readonly registry: WorkspaceInstanceRegistry
  private readonly mailbox: PriorityMailbox
  private readonly futures: CorrelationFutureStore
  private readonly now: () => number
  private readonly minDeadlineMs: number
  private readonly maxQueryDeadlineMs: number
  private readonly maxCausationDepth: number
  private readonly maxRunningInstancesPerSession: number
  private readonly maxReadonlyWorkersPerInstance: number
  private readonly maxWriteWorkersPerInstance: number
  private readonly maxControlWorkersPerInstance: number
  private readonly idempotencyKeys = new Map<string, string>()
  private readonly envelopes = new Map<string, WorkspaceEnvelope>()
  private readonly resultsByEnvelopeId = new Map<string, WorkspaceEnvelopeResult>()
  private readonly debugEvents: WorkspaceCrewDebugEvent[] = []
  private readonly debugEventListeners = new Set<WorkspaceCrewDebugEventListener>()
  private readonly runningInstanceIdsByCrew = new Map<string, Set<string>>()
  private readonly runningWorkerCountsByInstance = new Map<
    string,
    WorkspaceRunningWorkerCounts
  >()
  private readonly runningEnvelopeIds = new Set<string>()
  private nextDebugSequence = 1

  constructor(options: WorkspaceCrewBrokerOptions) {
    this.registry = options.registry
    this.mailbox = options.mailbox ?? new PriorityMailbox()
    this.futures = options.futures ?? new CorrelationFutureStore()
    this.now = options.now ?? Date.now
    this.minDeadlineMs = options.minDeadlineMs ?? DefaultMinDeadlineMs
    this.maxQueryDeadlineMs = options.maxQueryDeadlineMs ?? DefaultMaxQueryDeadlineMs
    this.maxCausationDepth = options.maxCausationDepth ?? DefaultMaxCausationDepth
    this.maxRunningInstancesPerSession =
      options.maxRunningInstancesPerSession ?? DefaultMaxRunningInstancesPerSession
    this.maxReadonlyWorkersPerInstance =
      options.maxReadonlyWorkersPerInstance ??
      options.maxWorkersPerInstance ??
      DefaultMaxReadonlyWorkersPerInstance
    this.maxWriteWorkersPerInstance =
      options.maxWriteWorkersPerInstance ??
      options.maxWorkersPerInstance ??
      DefaultMaxWriteWorkersPerInstance
    this.maxControlWorkersPerInstance =
      options.maxWorkersPerInstance ?? DefaultMaxWriteWorkersPerInstance
    if (options.onDebugEvent) this.debugEventListeners.add(options.onDebugEvent)
  }

  public subscribeDebugEvents(listener: WorkspaceCrewDebugEventListener): () => void {
    this.debugEventListeners.add(listener)
    return () => {
      this.debugEventListeners.delete(listener)
    }
  }

  public submitEnvelope(envelope: WorkspaceEnvelope): WorkspaceCrewBrokerSubmitResult {
    const validationFailure = this.validateEnvelope(envelope)
    if (validationFailure) {
      const result = createWorkspaceEnvelopeResult({
        envelope,
        status: WorkspaceEnvelopeStatus.Rejected,
        summary: validationFailure.message,
        code: validationFailure.code,
        message: validationFailure.message,
      })
      this.recordEnvelopeDebugEvent(envelope, 'envelope-rejected', result)
      return { kind: 'rejected', envelope, result }
    }

    const idempotencyKey = envelope.constraints.idempotencyKey!.trim()
    const existingEnvelopeId = this.idempotencyKeys.get(idempotencyKey)
    if (existingEnvelopeId) {
      const existingFuture = this.futures.get(existingEnvelopeId)
      const existingEnvelope =
        existingFuture?.envelope ?? this.envelopes.get(existingEnvelopeId) ?? envelope
      const result =
        this.resultsByEnvelopeId.get(existingEnvelopeId) ??
        existingFuture?.result ??
        createWorkspaceEnvelopeResult({
          envelope: existingEnvelope,
          status: WorkspaceEnvelopeStatus.Accepted,
          summary: 'Workspace envelope already accepted for this idempotency key.',
        })
      this.recordEnvelopeDebugEvent(envelope, 'envelope-duplicate', result)
      return {
        kind: 'duplicate',
        envelope,
        existingEnvelopeId,
        result,
        future: existingFuture,
      }
    }

    this.idempotencyKeys.set(idempotencyKey, envelope.envelopeId)
    this.envelopes.set(envelope.envelopeId, envelope)
    const future = envelope.verb === 'notify' ? null : this.futures.create(envelope, this.now())
    this.mailbox.enqueue(envelope, this.now())
    const result = createWorkspaceEnvelopeResult({
      envelope,
      status: WorkspaceEnvelopeStatus.Accepted,
      summary: 'Workspace envelope accepted.',
    })
    this.resultsByEnvelopeId.set(envelope.envelopeId, result)
    this.registry.updateLastEnvelopeStatus(envelope.toInstanceId, result.status)
    this.recordEnvelopeDebugEvent(envelope, 'envelope-accepted', result)
    return { kind: 'accepted', envelope, result, future }
  }

  public markInstanceRunning(instanceId: string, envelope?: WorkspaceEnvelope): boolean {
    const instance = this.registry.getInstance(instanceId)
    if (!instance || !this.canMarkInstanceRunning(instanceId, envelope)) return false
    const kind = this.getWorkerBudgetKind(envelope)
    const counts = this.getRunningWorkerCounts(instanceId)
    this.runningWorkerCountsByInstance.set(instanceId, {
      ...counts,
      [kind]: counts[kind] + 1,
    })
    this.ensureRunningSet(instance.parentCrewSessionId).add(instanceId)
    this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Running)
    return true
  }

  public releaseInstanceRunning(instanceId: string, envelope?: WorkspaceEnvelope): number {
    const instance = this.registry.getInstance(instanceId)
    if (!instance) return 0
    return this.releaseRunningSlot(instance, envelope)
  }

  public blockInstanceOnFuture(instanceId: string, envelopeId: string): boolean {
    const instance = this.registry.getInstance(instanceId)
    if (!instance || !this.futures.get(envelopeId)) return false
    this.releaseRunningSlot(instance)
    this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Blocked)
    this.recordDebugEvent({
      parentCrewSessionId: instance.parentCrewSessionId,
      instanceId,
      laneSourceSessionId: instance.laneSourceSessionId,
      runId: toNullable(this.registry.getAgentRunForInstance(instanceId)?.runId),
      envelopeId,
      correlationId: toNullable(this.futures.get(envelopeId)?.envelope.correlationId),
      causationChain: this.futures.get(envelopeId)?.envelope.causationChain ?? [],
      kind: 'instance-blocked-on-future',
      payload: {
        releasedBrokerRunningSlot: true,
      },
    })
    return true
  }

  public startNextEnvelopeForInstance(instanceId: string): WorkspaceCrewBrokerStartResult {
    const entries = this.mailbox.list(instanceId)
    if (entries.isEmpty) return { kind: 'empty' }
    const next = entries.find((entry) =>
      this.canMarkInstanceRunning(instanceId, entry.envelope)
    )
    if (!next) return { kind: 'busy' }
    if (!this.markInstanceRunning(instanceId, next.envelope)) return { kind: 'busy' }

    const dequeued = this.mailbox.remove(next.envelope.envelopeId)
    if (!dequeued) {
      this.releaseInstanceRunning(instanceId, next.envelope)
      return { kind: 'empty' }
    }

    const envelope = dequeued.envelope
    this.runningEnvelopeIds.add(envelope.envelopeId)
    const result = createWorkspaceEnvelopeResult({
      envelope,
      status: WorkspaceEnvelopeStatus.Running,
      summary: 'Workspace envelope running.',
    })
    this.resultsByEnvelopeId.set(envelope.envelopeId, result)
    this.registry.updateLastEnvelopeStatus(envelope.toInstanceId, result.status)
    this.recordEnvelopeDebugEvent(envelope, 'envelope-running', result)
    return {
      kind: 'started',
      envelope,
      result,
      future: this.futures.get(envelope.envelopeId),
    }
  }

  public resolveEnvelope(
    envelopeId: string,
    result: WorkspaceEnvelopeResult
  ): WorkspaceEnvelopeResult {
    const resolved = this.futures.resolve(envelopeId, result) ?? result
    const envelope = this.futures.get(envelopeId)?.envelope ?? this.envelopes.get(envelopeId)
    if (envelope) {
      this.completeEnvelopeLifecycle(envelope, resolved)
      this.recordEnvelopeDebugEvent(envelope, 'envelope-resolved', resolved)
    }
    return resolved
  }

  public expireDeadlines(now = this.now()): WorkspaceEnvelopeResult[] {
    const results = this.futures.expireDeadlines(now)
    for (const result of results) {
      const envelope = this.futures.get(result.envelopeId)?.envelope
      if (!envelope) continue
      this.completeEnvelopeLifecycle(envelope, result)
      this.recordEnvelopeDebugEvent(envelope, 'envelope-timeout', result)
    }
    return results
  }

  public cancelEnvelope(envelopeId: string, reason = 'Workspace envelope cancelled.'): WorkspaceEnvelopeResult {
    const result = this.futures.cancel(envelopeId, reason)
    if (result) {
      const envelope = this.futures.get(envelopeId)?.envelope ?? this.envelopes.get(envelopeId)
      if (envelope) {
        this.completeEnvelopeLifecycle(envelope, result)
        this.recordEnvelopeDebugEvent(envelope, 'envelope-cancelled', result)
      }
      return result
    }

    const envelope = this.envelopes.get(envelopeId)
    if (envelope) {
      const cancelled = createWorkspaceEnvelopeResult({
        envelope,
        status: WorkspaceEnvelopeStatus.Cancelled,
        summary: reason,
        code: 'cancelled',
        message: reason,
      })
      this.completeEnvelopeLifecycle(envelope, cancelled)
      this.recordEnvelopeDebugEvent(envelope, 'envelope-cancelled', cancelled)
      return cancelled
    }

    return {
      envelopeId,
      correlationId: envelopeId,
      status: WorkspaceEnvelopeStatus.Cancelled,
      summary: reason,
      artifacts: [],
      error: {
        code: 'cancelled',
        message: reason,
      },
    }
  }

  public cancelInstance(
    instanceId: string,
    reason = 'Workspace instance cancelled.'
  ): WorkspaceEnvelopeResult[] {
    const cancelled: WorkspaceEnvelopeResult[] = []
    const seenEnvelopeIds = new Set<string>()
    const affectedRequesterIds = new Set<string>()

    for (const envelope of this.envelopes.values()) {
      if (envelope.fromInstanceId !== instanceId && envelope.toInstanceId !== instanceId) continue
      if (seenEnvelopeIds.has(envelope.envelopeId)) continue

      const currentResult = this.resultsByEnvelopeId.get(envelope.envelopeId)
      if (currentResult && isTerminalWorkspaceEnvelopeStatus(currentResult.status)) continue

      seenEnvelopeIds.add(envelope.envelopeId)
      const result = this.cancelEnvelope(envelope.envelopeId, reason)
      cancelled.push(result)

      if (envelope.fromInstanceId !== instanceId) {
        affectedRequesterIds.add(envelope.fromInstanceId)
      }
    }

    // 仅当请求方不再阻塞在任何未完成 envelope 上时，才把它从 blocked 解到 idle。
    // 否则它可能还在等其它工作区的委托，过早置 idle 会丢失它真实的 blocked 状态。
    for (const requesterId of affectedRequesterIds) {
      if (!this.hasPendingEnvelopeFrom(requesterId)) {
        this.registry.setInstanceStatus(requesterId, WorkspaceInstanceStatus.Idle)
      }
    }

    this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Suspended, {
      runStatus: WorkspaceRunStatus.Interrupted,
    })
    this.clearRunningSlots(instanceId)
    return cancelled
  }

  private hasPendingEnvelopeFrom(instanceId: string): boolean {
    for (const envelope of this.envelopes.values()) {
      if (envelope.fromInstanceId !== instanceId) continue
      const result = this.resultsByEnvelopeId.get(envelope.envelopeId)
      if (!result || !isTerminalWorkspaceEnvelopeStatus(result.status)) return true
    }
    return false
  }

  public mailboxDepth(instanceId?: string): number {
    return this.mailbox.depth(instanceId)
  }

  public drainMailbox(instanceId: string): ReturnType<PriorityMailbox['drain']> {
    return this.mailbox.drain(instanceId)
  }

  public getEnvelope(envelopeId: string): Nullable<WorkspaceEnvelope> {
    return toNullable(this.envelopes.get(envelopeId))
  }

  public getEnvelopeResult(envelopeId: string): Nullable<WorkspaceEnvelopeResult> {
    return toNullable(this.resultsByEnvelopeId.get(envelopeId))
  }

  public getRunningInstanceCount(parentCrewSessionId: string): number {
    return this.ensureRunningSet(parentCrewSessionId).size
  }

  public buildPresenceSnapshot(parentCrewSessionId: string): WorkspaceCrewPresenceSnapshot {
    return {
      parentCrewSessionId,
      instances: this.registry.listInstancesByCrew(parentCrewSessionId).map((instance) => {
        const run = this.registry.getAgentRunForInstance(instance.instanceId)
        return {
          instanceId: instance.instanceId,
          label: instance.label,
          spaceKind: instance.spaceKind,
          workspaceRoot: instance.root,
          status: instance.status,
          mailboxDepth: this.mailboxDepth(instance.instanceId),
          runId: toNullable(run?.runId),
          runKind: toNullable(run?.runKind),
          runStatus: toNullable(run?.runStatus),
          lastEnvelopeStatus: toNullable(run?.lastEnvelopeStatus),
          updatedAt: instance.updatedAt,
        }
      }),
    }
  }

  public recordDebugEvent(input: WorkspaceCrewDebugEventInput): WorkspaceCrewDebugEvent {
    const event: WorkspaceCrewDebugEvent = {
      eventId: `crew-debug-${this.nextDebugSequence}`,
      sequence: this.nextDebugSequence,
      timestamp: this.now(),
      ...input,
    }
    this.nextDebugSequence += 1
    this.debugEvents.push(event)
    for (const listener of this.debugEventListeners) {
      listener(event)
    }
    return event
  }

  public listDebugEvents(parentCrewSessionId: string): WorkspaceCrewDebugEvent[] {
    return this.debugEvents.filter((event) => event.parentCrewSessionId === parentCrewSessionId)
  }

  public buildDebugSnapshot(
    parentCrewSessionId: string,
    selectedScope: WorkspaceCrewDebugScope = { kind: 'crew' },
    options: WorkspaceCrewDebugSnapshotOptions = {}
  ): CrewDebugSnapshot {
    return buildCrewDebugSnapshot({
      parentCrewSessionId,
      selectedScope,
      instances: this.registry.listInstancesByCrew(parentCrewSessionId),
      runs: this.registry.listAgentRunsByCrew(parentCrewSessionId),
      envelopes: [...this.envelopes.values()]
        .filter((envelope) => {
          const from = this.registry.getInstance(envelope.fromInstanceId)
          const to = this.registry.getInstance(envelope.toInstanceId)
          return (
            from?.parentCrewSessionId === parentCrewSessionId ||
            to?.parentCrewSessionId === parentCrewSessionId
          )
        }),
      deadlineFutures: this.futures.snapshot().map((future) => ({
        envelopeId: future.envelopeId,
        correlationId: future.correlationId,
        fromInstanceId: future.fromInstanceId,
        toInstanceId: future.toInstanceId,
        deadlineAt: future.deadlineAt,
        state: future.state,
        resultStatus: toNullable(future.result?.status),
      })),
      idleSuspendPendingCount: options.idleSuspendPendingCount,
      resultsByEnvelopeId: this.resultsByEnvelopeId,
      events: this.listDebugEvents(parentCrewSessionId),
    })
  }

  private validateEnvelope(envelope: WorkspaceEnvelope): Nullable<WorkspaceEnvelopeValidationFailure> {
    if (!this.registry.getInstance(envelope.fromInstanceId)) return {
        code: 'source-instance-missing',
        message: `Source instance "${envelope.fromInstanceId}" is not registered.`,
      }
    if (!this.registry.getInstance(envelope.toInstanceId)) return {
        code: 'target-instance-missing',
        message: `Target instance "${envelope.toInstanceId}" is not registered.`,
      }
    if (!envelope.constraints.deadlineMs || envelope.constraints.deadlineMs < this.minDeadlineMs) return {
        code: 'deadline-invalid',
        message: 'Workspace envelope requires a deadline that is long enough to admit.',
      }
    if (!envelope.constraints.idempotencyKey?.trim()) return {
        code: 'idempotency-key-missing',
        message: 'Workspace envelope requires an idempotency key.',
      }
    if (envelope.causationChain.length > this.maxCausationDepth) return {
        code: 'causation-depth-exceeded',
        message: 'Workspace envelope causation chain exceeds the configured depth limit.',
      }
    if (new Set(envelope.causationChain).size !== envelope.causationChain.length) return {
        code: 'causation-loop',
        message: 'Workspace envelope causation chain contains a repeated instance.',
      }
    if (envelope.causationChain.includes(envelope.toInstanceId)) return {
        code: 'causation-loop',
        message: 'Workspace envelope causation chain would loop back to the target instance.',
      }
    if (envelope.verb === 'query' && !envelope.constraints.readonly) return {
        code: 'query-readonly-required',
        message: 'Workspace query envelopes must be readonly.',
      }
    if (envelope.verb === 'query' && envelope.constraints.deadlineMs > this.maxQueryDeadlineMs) return {
        code: 'query-deadline-too-long',
        message: 'Workspace query envelopes require a short deadline.',
      }
    return null
  }

  private recordEnvelopeDebugEvent(
    envelope: WorkspaceEnvelope,
    kind: string,
    result: WorkspaceEnvelopeResult
  ): void {
    const target = this.registry.getInstance(envelope.toInstanceId)
    const source = this.registry.getInstance(envelope.fromInstanceId)
    const instance = target ?? source
    if (!instance) return
    this.recordDebugEvent({
      parentCrewSessionId: instance.parentCrewSessionId,
      instanceId: instance.instanceId,
      laneSourceSessionId: instance.laneSourceSessionId,
      runId: toNullable(this.registry.getAgentRunForInstance(instance.instanceId)?.runId),
      envelopeId: envelope.envelopeId,
      correlationId: envelope.correlationId,
      causationChain: envelope.causationChain,
      kind,
      payload: {
        status: result.status,
        executionTaskStatus: mapWorkspaceEnvelopeStatusToExecutionTaskStatus(result.status),
        summary: result.summary,
        error: toNullable(result.error),
      },
    })
  }

  private ensureRunningSet(parentCrewSessionId: string): Set<string> {
    const existing = this.runningInstanceIdsByCrew.get(parentCrewSessionId)
    if (existing) return existing
    const created = new Set<string>()
    this.runningInstanceIdsByCrew.set(parentCrewSessionId, created)
    return created
  }

  private completeEnvelopeLifecycle(
    envelope: WorkspaceEnvelope,
    result: WorkspaceEnvelopeResult
  ): void {
    this.mailbox.remove(envelope.envelopeId)
    this.resultsByEnvelopeId.set(envelope.envelopeId, result)
    this.registry.updateLastEnvelopeStatus(envelope.toInstanceId, result.status)
    if (!isTerminalWorkspaceEnvelopeStatus(result.status)) return

    const target = this.registry.getInstance(envelope.toInstanceId)
    if (target && this.runningEnvelopeIds.delete(envelope.envelopeId)) {
      const remainingWorkerCount = this.releaseRunningSlot(target, envelope)
      if (remainingWorkerCount === 0 && target.status !== WorkspaceInstanceStatus.Suspended) {
        this.registry.setInstanceStatus(target.instanceId, WorkspaceInstanceStatus.Idle)
      }
    }

    if (!this.hasPendingEnvelopeFrom(envelope.fromInstanceId)) {
      const requester = this.registry.getInstance(envelope.fromInstanceId)
      if (requester && requester.status !== WorkspaceInstanceStatus.Suspended) {
        this.registry.setInstanceStatus(requester.instanceId, WorkspaceInstanceStatus.Idle)
      }
    }
  }

  private canMarkInstanceRunning(
    instanceId: string,
    envelope?: WorkspaceEnvelope
  ): boolean {
    const instance = this.registry.getInstance(instanceId)
    if (!instance) return false

    const counts = this.getRunningWorkerCounts(instanceId)
    const kind = this.getWorkerBudgetKind(envelope)
    if (counts[kind] >= this.getMaxWorkersForBudgetKind(kind)) return false

    const running = this.ensureRunningSet(instance.parentCrewSessionId)
    return !(
      this.countRunningWorkers(counts) === 0 &&
      running.size >= this.maxRunningInstancesPerSession
    )
  }

  private getWorkerBudgetKind(envelope?: WorkspaceEnvelope): WorkspaceWorkerBudgetKind {
    if (!envelope) return 'control'
    return envelope.constraints.readonly ? 'readonly' : 'write'
  }

  private getMaxWorkersForBudgetKind(kind: WorkspaceWorkerBudgetKind): number {
    switch (kind) {
      case 'readonly':
        return this.maxReadonlyWorkersPerInstance
      case 'write':
        return this.maxWriteWorkersPerInstance
      case 'control':
        return this.maxControlWorkersPerInstance
    }
  }

  private getRunningWorkerCounts(instanceId: string): WorkspaceRunningWorkerCounts {
    return this.runningWorkerCountsByInstance.get(instanceId) ?? {
      readonly: 0,
      write: 0,
      control: 0,
    }
  }

  private countRunningWorkers(counts: WorkspaceRunningWorkerCounts): number {
    return counts.readonly + counts.write + counts.control
  }

  private releaseRunningSlot(instance: WorkspaceInstance, envelope?: WorkspaceEnvelope): number {
    const counts = this.getRunningWorkerCounts(instance.instanceId)
    const kind = this.getWorkerBudgetKind(envelope)
    if (counts[kind] <= 0) return this.countRunningWorkers(counts)

    const nextCounts = {
      ...counts,
      [kind]: counts[kind] - 1,
    }
    const remainingWorkerCount = this.countRunningWorkers(nextCounts)
    if (remainingWorkerCount > 0) {
      this.runningWorkerCountsByInstance.set(instance.instanceId, nextCounts)
      return remainingWorkerCount
    }

    this.runningWorkerCountsByInstance.delete(instance.instanceId)
    this.ensureRunningSet(instance.parentCrewSessionId).delete(instance.instanceId)
    return 0
  }

  private clearRunningSlots(instanceId: string): void {
    const instance = this.registry.getInstance(instanceId)
    this.runningWorkerCountsByInstance.delete(instanceId)
    if (!instance) {
      for (const running of this.runningInstanceIdsByCrew.values()) {
        running.delete(instanceId)
      }
      return
    }
    this.ensureRunningSet(instance.parentCrewSessionId).delete(instanceId)
  }
}

export { WorkspaceCrewBroker }
export type {
  WorkspaceCrewBrokerOptions,
  WorkspaceCrewBrokerStartResult,
  WorkspaceCrewBrokerSubmitResult,
  WorkspaceCrewDebugEventInput,
}
