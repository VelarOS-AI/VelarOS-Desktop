import { toNullable } from '@velaros/core'

import { buildCrewDebugSnapshot } from './debug-projection'
import {
  isTerminalWorkspaceEnvelopeStatus,
  mapWorkspaceEnvelopeStatusToExecutionTaskStatus,
} from './envelope-status'
import { type WorkspaceInstanceRegistry } from './instance-registry'
import type {
  CrewDebugSnapshot,
  WorkspaceCrewDebugEvent,
  WorkspaceCrewDebugScope,
  WorkspaceCrewPresenceSnapshot,
  WorkspaceEnvelope,
  WorkspaceEnvelopeResult,
} from './types'
import {
  WorkspaceEnvelopeStatus,
  WorkspaceInstanceStatus,
  WorkspaceRunStatus,
} from './types'

type WorkspaceEnvelopeLedgerSubmitResult =
  | {
      kind: 'accepted'
      envelope: WorkspaceEnvelope
      result: WorkspaceEnvelopeResult
    }
  | {
      kind: 'duplicate'
      envelope: WorkspaceEnvelope
      existingEnvelopeId: string
      result: WorkspaceEnvelopeResult
    }
  | {
      kind: 'rejected'
      envelope: WorkspaceEnvelope
      result: WorkspaceEnvelopeResult
    }

type WorkspaceCrewDebugEventListener = (event: WorkspaceCrewDebugEvent) => void

interface WorkspaceEnvelopeLedgerOptions {
  registry: WorkspaceInstanceRegistry
  now?: () => number
  minDeadlineMs?: number
  maxQueryDeadlineMs?: number
  maxCausationDepth?: number
  onDebugEvent?: WorkspaceCrewDebugEventListener
}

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

function createWorkspaceEnvelopeResult(input: {
  envelope: WorkspaceEnvelope
  status: WorkspaceEnvelopeResult['status']
  summary: string
  code?: string
  message?: string
}): WorkspaceEnvelopeResult {
  return {
    envelopeId: input.envelope.envelopeId,
    correlationId: input.envelope.correlationId,
    status: input.status,
    summary: input.summary,
    artifacts: [],
    ...(input.code || input.message
      ? {
          error: {
            code: input.code ?? input.status,
            message: input.message ?? input.summary,
          },
        }
      : {}),
  }
}

/**
 * 单进程信封台账：记录 crew 信封的接收/去重/终态与 run 投影，供 presence 与 debug 快照读取。
 *
 * 它不做排队、并发预算或 future 等待——信封被接受后由 WorkspaceCrewRuntime 直接经
 * SubAgentDispatcher 执行，并发节流与写串行化（workspace-mutate 写锁）都在 dispatcher 内完成。
 */
class WorkspaceEnvelopeLedger {
  private readonly registry: WorkspaceInstanceRegistry
  private readonly now: () => number
  private readonly minDeadlineMs: number
  private readonly maxQueryDeadlineMs: number
  private readonly maxCausationDepth: number
  private readonly idempotencyKeys = new Map<string, string>()
  private readonly envelopes = new Map<string, WorkspaceEnvelope>()
  private readonly resultsByEnvelopeId = new Map<string, WorkspaceEnvelopeResult>()
  private readonly acceptedAtByEnvelopeId = new Map<string, number>()
  private readonly runningEnvelopeIds = new Set<string>()
  private readonly debugEvents: WorkspaceCrewDebugEvent[] = []
  private readonly debugEventListeners = new Set<WorkspaceCrewDebugEventListener>()
  private nextDebugSequence = 1

  constructor(options: WorkspaceEnvelopeLedgerOptions) {
    this.registry = options.registry
    this.now = options.now ?? Date.now
    this.minDeadlineMs = options.minDeadlineMs ?? DefaultMinDeadlineMs
    this.maxQueryDeadlineMs = options.maxQueryDeadlineMs ?? DefaultMaxQueryDeadlineMs
    this.maxCausationDepth = options.maxCausationDepth ?? DefaultMaxCausationDepth
    if (options.onDebugEvent) this.debugEventListeners.add(options.onDebugEvent)
  }

  public subscribeDebugEvents(listener: WorkspaceCrewDebugEventListener): () => void {
    this.debugEventListeners.add(listener)
    return () => {
      this.debugEventListeners.delete(listener)
    }
  }

  public submit(envelope: WorkspaceEnvelope): WorkspaceEnvelopeLedgerSubmitResult {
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
      const existingEnvelope = this.envelopes.get(existingEnvelopeId) ?? envelope
      const result =
        this.resultsByEnvelopeId.get(existingEnvelopeId) ??
        createWorkspaceEnvelopeResult({
          envelope: existingEnvelope,
          status: WorkspaceEnvelopeStatus.Accepted,
          summary: 'Workspace envelope already accepted for this idempotency key.',
        })
      this.recordEnvelopeDebugEvent(envelope, 'envelope-duplicate', result)
      return { kind: 'duplicate', envelope, existingEnvelopeId, result }
    }

    this.idempotencyKeys.set(idempotencyKey, envelope.envelopeId)
    this.envelopes.set(envelope.envelopeId, envelope)
    this.acceptedAtByEnvelopeId.set(envelope.envelopeId, this.now())
    const result = createWorkspaceEnvelopeResult({
      envelope,
      status: WorkspaceEnvelopeStatus.Accepted,
      summary: 'Workspace envelope accepted.',
    })
    this.resultsByEnvelopeId.set(envelope.envelopeId, result)
    this.registry.updateLastEnvelopeStatus(envelope.toInstanceId, result.status)
    this.recordEnvelopeDebugEvent(envelope, 'envelope-accepted', result)
    return { kind: 'accepted', envelope, result }
  }

  public markEnvelopeRunning(envelopeId: string): Nullable<WorkspaceEnvelopeResult> {
    const envelope = this.envelopes.get(envelopeId)
    if (!envelope) return null
    const current = this.resultsByEnvelopeId.get(envelopeId)
    if (current && isTerminalWorkspaceEnvelopeStatus(current.status)) return current

    this.runningEnvelopeIds.add(envelopeId)
    const result = createWorkspaceEnvelopeResult({
      envelope,
      status: WorkspaceEnvelopeStatus.Running,
      summary: 'Workspace envelope running.',
    })
    this.resultsByEnvelopeId.set(envelopeId, result)
    this.registry.updateLastEnvelopeStatus(envelope.toInstanceId, result.status)
    if (this.registry.getInstance(envelope.toInstanceId)) {
      this.registry.setInstanceStatus(envelope.toInstanceId, WorkspaceInstanceStatus.Running)
    }
    this.recordEnvelopeDebugEvent(envelope, 'envelope-running', result)
    return result
  }

  public blockRequesterOnEnvelope(instanceId: string, envelopeId: string): boolean {
    const instance = this.registry.getInstance(instanceId)
    const envelope = this.envelopes.get(envelopeId)
    if (!instance || !envelope) return false
    this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Blocked)
    this.recordDebugEvent({
      parentCrewSessionId: instance.parentCrewSessionId,
      instanceId,
      laneSourceSessionId: instance.laneSourceSessionId,
      runId: toNullable(this.registry.getAgentRunForInstance(instanceId)?.runId),
      envelopeId,
      correlationId: envelope.correlationId,
      causationChain: envelope.causationChain,
      kind: 'instance-blocked-on-future',
      payload: {},
    })
    return true
  }

  /**
   * 幂等落终态：已终态的信封原样返回既有结果，否则写入结果并完成实例状态回收
   *（目标无其它 running 信封 → idle；请求方无未决信封 → idle）。
   */
  public resolveEnvelope(
    envelopeId: string,
    result: WorkspaceEnvelopeResult
  ): WorkspaceEnvelopeResult {
    const envelope = this.envelopes.get(envelopeId)
    if (!envelope) return result
    const current = this.resultsByEnvelopeId.get(envelopeId)
    if (current && isTerminalWorkspaceEnvelopeStatus(current.status)) return current

    this.resultsByEnvelopeId.set(envelopeId, result)
    this.registry.updateLastEnvelopeStatus(envelope.toInstanceId, result.status)
    this.recordEnvelopeDebugEvent(
      envelope,
      result.status === WorkspaceEnvelopeStatus.Cancelled
        ? 'envelope-cancelled'
        : 'envelope-resolved',
      result
    )
    if (!isTerminalWorkspaceEnvelopeStatus(result.status)) return result

    if (this.runningEnvelopeIds.delete(envelopeId)) {
      const target = this.registry.getInstance(envelope.toInstanceId)
      if (
        target &&
        target.status !== WorkspaceInstanceStatus.Suspended &&
        !this.hasRunningEnvelopeTo(target.instanceId)
      ) {
        this.registry.setInstanceStatus(target.instanceId, WorkspaceInstanceStatus.Idle)
      }
    }

    if (!this.hasPendingEnvelopeFrom(envelope.fromInstanceId)) {
      const requester = this.registry.getInstance(envelope.fromInstanceId)
      if (requester && requester.status !== WorkspaceInstanceStatus.Suspended) {
        this.registry.setInstanceStatus(requester.instanceId, WorkspaceInstanceStatus.Idle)
      }
    }
    return result
  }

  public suspendInstanceAsInterrupted(instanceId: string): void {
    if (!this.registry.getInstance(instanceId)) return
    this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Suspended, {
      runStatus: WorkspaceRunStatus.Interrupted,
    })
  }

  public listOpenEnvelopesTouching(instanceId: string): WorkspaceEnvelope[] {
    const open: WorkspaceEnvelope[] = []
    for (const envelope of this.envelopes.values()) {
      if (envelope.fromInstanceId !== instanceId && envelope.toInstanceId !== instanceId) continue
      const result = this.resultsByEnvelopeId.get(envelope.envelopeId)
      if (result && isTerminalWorkspaceEnvelopeStatus(result.status)) continue
      open.push(envelope)
    }
    return open
  }

  public hasPendingEnvelopeFrom(instanceId: string): boolean {
    for (const envelope of this.envelopes.values()) {
      if (envelope.fromInstanceId !== instanceId) continue
      const result = this.resultsByEnvelopeId.get(envelope.envelopeId)
      if (!result || !isTerminalWorkspaceEnvelopeStatus(result.status)) return true
    }
    return false
  }

  public getEnvelope(envelopeId: string): Nullable<WorkspaceEnvelope> {
    return toNullable(this.envelopes.get(envelopeId))
  }

  public getEnvelopeResult(envelopeId: string): Nullable<WorkspaceEnvelopeResult> {
    return toNullable(this.resultsByEnvelopeId.get(envelopeId))
  }

  public pendingEnvelopeCountFor(instanceId: string): number {
    let count = 0
    for (const envelope of this.envelopes.values()) {
      if (envelope.toInstanceId !== instanceId) continue
      const result = this.resultsByEnvelopeId.get(envelope.envelopeId)
      if (result?.status === WorkspaceEnvelopeStatus.Accepted) count += 1
    }
    return count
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
          mailboxDepth: this.pendingEnvelopeCountFor(instance.instanceId),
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
      envelopes: [...this.envelopes.values()].filter((envelope) => {
        const from = this.registry.getInstance(envelope.fromInstanceId)
        const to = this.registry.getInstance(envelope.toInstanceId)
        return (
          from?.parentCrewSessionId === parentCrewSessionId ||
          to?.parentCrewSessionId === parentCrewSessionId
        )
      }),
      deadlineFutures: this.buildDeadlineFutureSnapshots(),
      idleSuspendPendingCount: options.idleSuspendPendingCount,
      resultsByEnvelopeId: this.resultsByEnvelopeId,
      events: this.listDebugEvents(parentCrewSessionId),
    })
  }

  /** 截止快照直接从信封台账推导：非终态即 pending，deadlineAt = 接受时间 + deadlineMs。 */
  private buildDeadlineFutureSnapshots(): Array<{
    envelopeId: string
    correlationId: string
    fromInstanceId: string
    toInstanceId: string
    deadlineAt: number
    state: 'pending' | 'resolved'
    resultStatus: Nullable<WorkspaceEnvelopeResult['status']>
  }> {
    const snapshots: Array<{
      envelopeId: string
      correlationId: string
      fromInstanceId: string
      toInstanceId: string
      deadlineAt: number
      state: 'pending' | 'resolved'
      resultStatus: Nullable<WorkspaceEnvelopeResult['status']>
    }> = []
    for (const envelope of this.envelopes.values()) {
      const acceptedAt = this.acceptedAtByEnvelopeId.get(envelope.envelopeId)
      if (acceptedAt === undefined || !envelope.constraints.deadlineMs) continue
      const result = this.resultsByEnvelopeId.get(envelope.envelopeId)
      const terminal = !!result && isTerminalWorkspaceEnvelopeStatus(result.status)
      snapshots.push({
        envelopeId: envelope.envelopeId,
        correlationId: envelope.correlationId,
        fromInstanceId: envelope.fromInstanceId,
        toInstanceId: envelope.toInstanceId,
        deadlineAt: acceptedAt + envelope.constraints.deadlineMs,
        state: terminal ? 'resolved' : 'pending',
        resultStatus: terminal ? result.status : null,
      })
    }
    return snapshots
  }

  private hasRunningEnvelopeTo(instanceId: string): boolean {
    for (const envelopeId of this.runningEnvelopeIds) {
      if (this.envelopes.get(envelopeId)?.toInstanceId === instanceId) return true
    }
    return false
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
}

export { createWorkspaceEnvelopeResult, WorkspaceEnvelopeLedger }
export type {
  WorkspaceCrewDebugEventInput,
  WorkspaceEnvelopeLedgerOptions,
  WorkspaceEnvelopeLedgerSubmitResult,
}
