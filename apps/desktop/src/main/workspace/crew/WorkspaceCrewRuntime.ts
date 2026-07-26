import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type {
  AgentRunRecord,
  CrewDebugSnapshot,
  WorkspaceCrewDebugEvent,
  WorkspaceCrewDebugScope,
  WorkspaceCrewPresenceSnapshot,
  WorkspaceEnvelope,
  WorkspaceEnvelopeResult,
  WorkspaceInstance,
} from './WorkspaceCrewContracts'
import {
  isTerminalWorkspaceEnvelopeStatus,
  WorkspaceEnvelopeStatus,
  WorkspaceInstanceStatus,
  WorkspaceRunStatus,
} from './WorkspaceCrewContracts'
import {
  createWorkspaceEnvelopeResult,
  WorkspaceEnvelopeLedger,
} from './WorkspaceCrewEnvelopeLedger'
import type { WorkspaceCrewExecutionBridge } from './WorkspaceCrewExecutionBridge'
import { WorkspaceInstanceRegistry } from './WorkspaceCrewInstanceRegistry'
import type {
  WorkspaceCrewDelegateRequest,
  WorkspaceCrewEnvelopeRequest,
} from './WorkspaceCrewToolContext'

interface WorkspaceCrewRootService {
  forkSessionContext: (
    sourceSessionId: string,
    targetSessionId: string,
    options?: {
      activeRootOverride?: LooseOptional<string>
      inheritBrowserContext?: boolean
    }
  ) => void
}

interface WorkspaceCrewRuntimeOptions {
  registry?: WorkspaceInstanceRegistry
  ledger?: WorkspaceEnvelopeLedger
  workspaceRootService?: WorkspaceCrewRootService
  executionBridge?: WorkspaceCrewExecutionBridge
  onDebugEvent?: (event: WorkspaceCrewDebugEvent) => void
  now?: () => number
  createEnvelopeId?: () => string
  createCorrelationId?: () => string
  /**
   * 注入式截止定时器。返回取消函数。默认走 `setTimeout`（unref，不阻塞退出），
   * 测试可注入受控实现来确定性触发委托超时。
   */
  scheduleDeadline?: (callback: () => void, delayMs: number) => () => void
  idleSuspendMs?: number
  scheduleIdleSuspend?: (callback: () => void, delayMs: number) => () => void
}

interface RegisterWorkspaceCrewInstanceInput {
  parentCrewSessionId: string
  instanceId: string
  label: string
  spaceKind: WorkspaceSpaceKind
  workspaceRoot?: LooseOptional<string>
  laneSourceSessionId?: string
  runId?: string
  runKind?: 'principal' | 'background'
  title?: string
}

interface RetryWorkspaceCrewEnvelopeOptions {
  reason?: string
}

interface InFlightWorkspaceCrewDelegate {
  envelopeId: string
  fromInstanceId: string
  toInstanceId: string
  abortController: AbortController
}

interface EnvelopeWaiter {
  promise: Promise<WorkspaceEnvelopeResult>
  resolve: (result: WorkspaceEnvelopeResult) => void
}

function createEnvelopeWaiter(): EnvelopeWaiter {
  let resolve: (result: WorkspaceEnvelopeResult) => void = () => undefined
  const promise = new Promise<WorkspaceEnvelopeResult>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/**
 * Crew 工作区委托运行时：跨工作区代理（dispatch_agent target.workspace_id）的接入层。
 *
 * 信封被接受后直接经 executionBridge 交给 SubAgentDispatcher 执行——没有排队和并发预算，
 * dispatcher 自己的并发信号量与 workspace-mutate 写锁负责节流和写串行化。本层只保留：
 * 幂等去重、截止时间 abort、cancel/retry、presence/debug 投影和 lane 空闲挂起。
 */
class WorkspaceCrewRuntime {
  public readonly registry: WorkspaceInstanceRegistry
  public readonly ledger: WorkspaceEnvelopeLedger
  private readonly workspaceRootService: Nullable<WorkspaceCrewRootService>
  private executionBridge: Nullable<WorkspaceCrewExecutionBridge>
  private readonly now: () => number
  private readonly createEnvelopeId: () => string
  private readonly createCorrelationId: () => string
  private readonly scheduleDeadline: (callback: () => void, delayMs: number) => () => void
  private readonly idleSuspendMs: number
  private readonly scheduleIdleSuspend: (callback: () => void, delayMs: number) => () => void
  private readonly inFlightDelegates = new Map<string, InFlightWorkspaceCrewDelegate>()
  private readonly waitersByEnvelopeId = new Map<string, EnvelopeWaiter>()
  private readonly deadlineTimersByEnvelopeId = new Map<string, () => void>()
  private readonly idleSuspendTimers = new Map<string, () => void>()
  private nextId = 1

  constructor(options: WorkspaceCrewRuntimeOptions = {}) {
    this.now = options.now ?? Date.now
    this.registry = options.registry ?? new WorkspaceInstanceRegistry({ now: this.now })
    this.ledger =
      options.ledger ??
      new WorkspaceEnvelopeLedger({
        registry: this.registry,
        now: this.now,
        onDebugEvent: options.onDebugEvent,
      })
    this.workspaceRootService = toNullable(options.workspaceRootService)
    this.executionBridge = toNullable(options.executionBridge)
    this.createEnvelopeId = options.createEnvelopeId ?? (() => this.createStableId('crew-env'))
    this.createCorrelationId =
      options.createCorrelationId ?? (() => this.createStableId('crew-correlation'))
    this.scheduleDeadline =
      options.scheduleDeadline ?? WorkspaceCrewRuntime.createDefaultScheduler('delegateDeadline')
    this.idleSuspendMs = options.idleSuspendMs ?? 5 * 60_000
    this.scheduleIdleSuspend =
      options.scheduleIdleSuspend ?? WorkspaceCrewRuntime.createDefaultScheduler('idleSuspend')
  }

  /**
   * 重新绑定本轮 turn 的执行桥。runtime 是 session 级长生命周期对象，但桥闭包捕获的
   * 是单个 turn 的 abortController/events/config——必须每轮刷新，否则后台委托会用到上一轮
   * 已失效的 turn 上下文。
   */
  public setExecutionBridge(bridge: Nullable<WorkspaceCrewExecutionBridge>): void {
    this.executionBridge = toNullable(bridge)
  }

  public dispose(): void {
    for (const inFlight of [...this.inFlightDelegates.values()]) {
      this.abortInFlightDelegate(inFlight, 'Workspace crew runtime disposed.')
      this.settleEnvelope(
        inFlight.envelopeId,
        this.createDetachedCancelledResult(inFlight.envelopeId, 'Workspace crew runtime disposed.')
      )
    }
    this.inFlightDelegates.clear()
    for (const [envelopeId, waiter] of [...this.waitersByEnvelopeId.entries()]) {
      waiter.resolve(
        this.createDetachedCancelledResult(envelopeId, 'Workspace crew runtime disposed.')
      )
    }
    this.waitersByEnvelopeId.clear()
    for (const cancel of this.deadlineTimersByEnvelopeId.values()) {
      cancel()
    }
    this.deadlineTimersByEnvelopeId.clear()
    for (const cancel of this.idleSuspendTimers.values()) {
      cancel()
    }
    this.idleSuspendTimers.clear()
    this.executionBridge = null
  }

  public hasInstance(instanceId: string): boolean {
    return !!this.registry.getInstance(instanceId)
  }

  public buildPresenceSnapshot(parentCrewSessionId: string): WorkspaceCrewPresenceSnapshot {
    return this.ledger.buildPresenceSnapshot(parentCrewSessionId)
  }

  public buildDebugSnapshot(
    parentCrewSessionId: string,
    selectedScope: WorkspaceCrewDebugScope = { kind: 'crew' }
  ): CrewDebugSnapshot {
    let idleSuspendPendingCount = 0
    for (const instanceId of this.idleSuspendTimers.keys()) {
      const instance = this.registry.getInstance(instanceId)
      if (instance?.parentCrewSessionId === parentCrewSessionId) idleSuspendPendingCount += 1
    }
    return this.ledger.buildDebugSnapshot(parentCrewSessionId, selectedScope, {
      idleSuspendPendingCount,
    })
  }

  public registerInstance(input: RegisterWorkspaceCrewInstanceInput): void {
    // 幂等：session 级 runtime 每轮都会被要求登记同一批工作区实例。已存在则跳过，避免
    // 覆盖其 status/run 投影（registry.registerInstance 会把状态重置回 idle、清 lastEnvelopeStatus）。
    if (this.hasInstance(input.instanceId)) return

    const laneSourceSessionId =
      input.laneSourceSessionId ?? `${input.parentCrewSessionId}:workspace-lane:${input.instanceId}`
    const workspaceRoot = input.workspaceRoot?.trim() ? input.workspaceRoot : null

    if (getSpaceDescriptor(input.spaceKind).binding === 'site') {
      this.workspaceRootService?.forkSessionContext(
        input.parentCrewSessionId,
        laneSourceSessionId,
        { inheritBrowserContext: true }
      )
    } else if (workspaceRoot) {
      this.workspaceRootService?.forkSessionContext(
        input.parentCrewSessionId,
        laneSourceSessionId,
        { activeRootOverride: workspaceRoot }
      )
    }

    this.registry.registerInstance({
      instanceId: input.instanceId,
      parentCrewSessionId: input.parentCrewSessionId,
      laneSourceSessionId,
      label: input.label,
      spaceKind: input.spaceKind,
      root: workspaceRoot,
      runId: input.runId,
      runKind: input.runKind,
      title: input.title,
    })
    this.scheduleIdleSuspendForInstance(input.instanceId)
  }

  public createToolContext(
    instanceId: string,
    principal: boolean
  ): {
    isPrincipal: () => boolean
    listInstances: () => ReturnType<WorkspaceInstanceRegistry['listInstancesByCrew']>
    delegate: (input: WorkspaceCrewDelegateRequest) => Promise<WorkspaceEnvelopeResult>
    submit: (input: WorkspaceCrewEnvelopeRequest) => Promise<WorkspaceEnvelopeResult>
  } {
    const sourceInstance = this.registry.getInstance(instanceId)
    const parentCrewSessionId = sourceInstance?.parentCrewSessionId ?? ''

    return {
      isPrincipal: () => principal,
      listInstances: () =>
        parentCrewSessionId ? this.registry.listInstancesByCrew(parentCrewSessionId) : [],
      submit: (input) => this.submitFromInstance(instanceId, input),
      delegate: (input) => this.delegateFromInstance(instanceId, input),
    }
  }

  public async delegateFromInstance(
    sourceInstanceId: string,
    request: WorkspaceCrewDelegateRequest
  ): Promise<WorkspaceEnvelopeResult> {
    if (request.verb !== 'delegate') {
      throw new AppError('VALIDATION', 'delegateFromInstance only accepts delegate requests.')
    }

    return this.submitFromInstance(sourceInstanceId, request)
  }

  public cancelEnvelope(
    envelopeId: string,
    reason = 'Workspace envelope cancelled.'
  ): WorkspaceEnvelopeResult {
    const inFlight = this.inFlightDelegates.get(envelopeId)
    if (inFlight) this.abortInFlightDelegate(inFlight, reason)
    return this.settleEnvelope(envelopeId, this.createCancelledResult(envelopeId, reason))
  }

  public cancelInstance(
    instanceId: string,
    reason = 'Workspace instance cancelled.'
  ): WorkspaceEnvelopeResult[] {
    for (const inFlight of this.inFlightDelegates.values()) {
      if (inFlight.fromInstanceId !== instanceId && inFlight.toInstanceId !== instanceId) continue
      this.abortInFlightDelegate(inFlight, reason)
    }
    const cancelled = this.ledger
      .listOpenEnvelopesTouching(instanceId)
      .map((envelope) =>
        this.settleEnvelope(
          envelope.envelopeId,
          this.createCancelledResult(envelope.envelopeId, reason)
        )
      )
    this.cancelIdleSuspendForInstance(instanceId)
    this.ledger.suspendInstanceAsInterrupted(instanceId)
    return cancelled
  }

  public async retryEnvelope(
    envelopeId: string,
    options: RetryWorkspaceCrewEnvelopeOptions = {}
  ): Promise<WorkspaceEnvelopeResult> {
    const originalEnvelope = this.ledger.getEnvelope(envelopeId)
    if (!originalEnvelope) return this.createEnvelopeMissingRetryResult(envelopeId)

    const originalResult = this.ledger.getEnvelopeResult(envelopeId)
    if (!this.isRetryableEnvelopeResult(originalResult))
      return createWorkspaceEnvelopeResult({
        envelope: originalEnvelope,
        status: WorkspaceEnvelopeStatus.Rejected,
        summary: 'Workspace envelope is not retryable.',
        code: 'workspace-envelope-not-retryable',
        message:
          'Only failed, timed out, rejected, or cancelled workspace envelopes can be retried.',
      })

    const retryEnvelope = this.createRetryEnvelope(originalEnvelope)
    const sourceInstance = this.registry.getInstance(originalEnvelope.fromInstanceId)
    const targetInstance = this.registry.getInstance(originalEnvelope.toInstanceId)
    const instance = targetInstance ?? sourceInstance
    if (instance) {
      this.ledger.recordDebugEvent({
        parentCrewSessionId: instance.parentCrewSessionId,
        instanceId: instance.instanceId,
        laneSourceSessionId: instance.laneSourceSessionId,
        runId: toNullable(this.registry.getAgentRunForInstance(instance.instanceId)?.runId),
        envelopeId: originalEnvelope.envelopeId,
        correlationId: originalEnvelope.correlationId,
        causationChain: originalEnvelope.causationChain,
        kind: 'envelope-retry-requested',
        payload: {
          retryEnvelopeId: retryEnvelope.envelopeId,
          reason: toNullable(options.reason),
        },
      })
    }

    return this.submitEnvelope(retryEnvelope)
  }

  public reconcileOrphanLanes(
    parentCrewSessionId: string,
    _reason = 'Workspace crew lane reconciled after restore.'
  ): AgentRunRecord[] {
    const activeInFlightInstanceIds = new Set<string>()
    for (const inFlight of this.inFlightDelegates.values()) {
      activeInFlightInstanceIds.add(inFlight.fromInstanceId)
      activeInFlightInstanceIds.add(inFlight.toInstanceId)
    }

    if (activeInFlightInstanceIds.size === 0)
      return this.registry.reconcileOrphanLanes(parentCrewSessionId)

    const reconciled: AgentRunRecord[] = []
    for (const instance of this.registry.listInstancesByCrew(parentCrewSessionId)) {
      if (activeInFlightInstanceIds.has(instance.instanceId)) continue
      if (
        instance.status !== WorkspaceInstanceStatus.Running &&
        instance.status !== WorkspaceInstanceStatus.Blocked
      )
        continue

      this.registry.setInstanceStatus(instance.instanceId, WorkspaceInstanceStatus.Suspended, {
        runStatus: WorkspaceRunStatus.Interrupted,
      })
      const run = this.registry.getAgentRunForInstance(instance.instanceId)
      if (run) reconciled.push(run)
    }
    return reconciled
  }

  public async submitFromInstance(
    sourceInstanceId: string,
    request: WorkspaceCrewEnvelopeRequest
  ): Promise<WorkspaceEnvelopeResult> {
    return this.submitEnvelope(this.createEnvelope(sourceInstanceId, request))
  }

  private async submitEnvelope(envelope: WorkspaceEnvelope): Promise<WorkspaceEnvelopeResult> {
    const sourceInstance = this.registry.getInstance(envelope.fromInstanceId)
    const targetInstance = this.registry.getInstance(envelope.toInstanceId)
    if (!sourceInstance || !targetInstance) {
      // 实例缺失由台账校验统一拒绝，保持 rejected 结果与 debug 事件一致。
      return this.ledger.submit(envelope).result
    }

    // 写委托准入：必须落在有 root 的 project 实例上；具体 workspace-mutate
    // 写锁由目标 edit sub-agent 在 SubAgentDispatcher 内统一获取。
    if (!envelope.constraints.readonly) {
      const writeRejection = this.validateWriteDelegate(envelope, targetInstance)
      if (writeRejection) return writeRejection
    }

    this.resumeInstanceForWork(envelope.fromInstanceId)
    const submitted = this.ledger.submit(envelope)
    if (submitted.kind === 'rejected') {
      this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
      return submitted.result
    }
    if (submitted.kind === 'duplicate') {
      const existingWaiter = this.waitersByEnvelopeId.get(submitted.existingEnvelopeId)
      if (envelope.verb !== 'notify' && existingWaiter) {
        this.ledger.blockRequesterOnEnvelope(envelope.fromInstanceId, submitted.existingEnvelopeId)
        try {
          return await existingWaiter.promise
        } finally {
          this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
        }
      }
      this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
      return submitted.result
    }

    const executionBridge = this.executionBridge
    if (!executionBridge)
      return this.settleEnvelope(
        envelope.envelopeId,
        this.createExecutionBridgeUnavailableResult(envelope)
      )

    this.scheduleEnvelopeDeadline(envelope)

    if (envelope.verb === 'notify') {
      this.startEnvelopeExecution(envelope, executionBridge)
      this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
      return submitted.result
    }

    const waiter = createEnvelopeWaiter()
    this.waitersByEnvelopeId.set(envelope.envelopeId, waiter)
    this.ledger.blockRequesterOnEnvelope(envelope.fromInstanceId, envelope.envelopeId)
    this.startEnvelopeExecution(envelope, executionBridge)
    try {
      return await waiter.promise
    } finally {
      this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
    }
  }

  /** 统一终结路径：幂等落台账终态、取消截止定时器并唤醒等待方。后到的结果直接被忽略。 */
  private settleEnvelope(
    envelopeId: string,
    result: WorkspaceEnvelopeResult
  ): WorkspaceEnvelopeResult {
    const current = this.ledger.getEnvelopeResult(envelopeId)
    const resolved =
      current && isTerminalWorkspaceEnvelopeStatus(current.status)
        ? current
        : this.ledger.resolveEnvelope(envelopeId, result)
    this.cancelEnvelopeDeadline(envelopeId)
    const waiter = this.waitersByEnvelopeId.get(envelopeId)
    if (waiter) {
      this.waitersByEnvelopeId.delete(envelopeId)
      waiter.resolve(resolved)
    }
    return resolved
  }

  private startEnvelopeExecution(
    envelope: WorkspaceEnvelope,
    executionBridge: WorkspaceCrewExecutionBridge
  ): void {
    const sourceInstance = this.registry.getInstance(envelope.fromInstanceId)
    if (!sourceInstance || !this.registry.getInstance(envelope.toInstanceId)) {
      this.settleEnvelope(
        envelope.envelopeId,
        createWorkspaceEnvelopeResult({
          envelope,
          status: WorkspaceEnvelopeStatus.Failed,
          summary: 'Workspace delegate instance disappeared before execution.',
          code: 'delegate-instance-missing',
          message: 'Workspace delegate instance disappeared before execution.',
        })
      )
      return
    }

    const abortController = new AbortController()
    this.inFlightDelegates.set(envelope.envelopeId, {
      envelopeId: envelope.envelopeId,
      fromInstanceId: envelope.fromInstanceId,
      toInstanceId: envelope.toInstanceId,
      abortController,
    })
    this.resumeInstanceForWork(envelope.toInstanceId)
    this.ledger.markEnvelopeRunning(envelope.envelopeId)
    // markEnvelopeRunning 之后重取目标实例，桥要看到 running 状态的投影。
    const targetInstance = this.registry.getInstance(envelope.toInstanceId)!

    void (async () => {
      try {
        const result = await executionBridge.runDelegate({
          envelope,
          sourceInstance,
          targetInstance,
          laneSourceSessionId: targetInstance.laneSourceSessionId,
          workspaceRoot: targetInstance.root,
          abortSignal: abortController.signal,
        })
        this.settleEnvelope(envelope.envelopeId, result)
      } catch (error) {
        // arch-guard:silent-catch-ok 错误已折入 envelope 失败结果回投递方，非静默
        this.settleEnvelope(
          envelope.envelopeId,
          createWorkspaceEnvelopeResult({
            envelope,
            status: WorkspaceEnvelopeStatus.Failed,
            summary: 'Workspace delegate failed before producing a result.',
            code: 'delegate-execution-error',
            message: AppError.getMessage(error),
          })
        )
      } finally {
        this.inFlightDelegates.delete(envelope.envelopeId)
        this.scheduleIdleSuspendForInstance(envelope.toInstanceId)
      }
    })()
  }

  private abortInFlightDelegate(inFlight: InFlightWorkspaceCrewDelegate, reason: string): void {
    if (!inFlight.abortController.signal.aborted) inFlight.abortController.abort(reason)
  }

  private scheduleEnvelopeDeadline(envelope: WorkspaceEnvelope): void {
    if (!envelope.constraints.deadlineMs) return
    if (this.deadlineTimersByEnvelopeId.has(envelope.envelopeId)) return
    const cancel = this.scheduleDeadline(() => {
      this.deadlineTimersByEnvelopeId.delete(envelope.envelopeId)
      const inFlight = this.inFlightDelegates.get(envelope.envelopeId)
      if (inFlight) this.abortInFlightDelegate(inFlight, 'crew-delegate-deadline-exceeded')
      this.settleEnvelope(
        envelope.envelopeId,
        createWorkspaceEnvelopeResult({
          envelope,
          status: WorkspaceEnvelopeStatus.Timeout,
          summary: 'Workspace delegate exceeded its envelope deadline.',
          code: 'deadline-timeout',
          message: 'Workspace delegate exceeded its envelope deadline.',
        })
      )
    }, envelope.constraints.deadlineMs)
    this.deadlineTimersByEnvelopeId.set(envelope.envelopeId, cancel)
  }

  private cancelEnvelopeDeadline(envelopeId: string): void {
    const cancel = this.deadlineTimersByEnvelopeId.get(envelopeId)
    if (!cancel) return
    this.deadlineTimersByEnvelopeId.delete(envelopeId)
    cancel()
  }

  private createEnvelope(
    sourceInstanceId: string,
    request: WorkspaceCrewEnvelopeRequest
  ): WorkspaceEnvelope {
    return {
      envelopeId: this.createEnvelopeId(),
      fromInstanceId: sourceInstanceId,
      toInstanceId: request.targetInstanceId,
      verb: request.verb,
      priority: request.priority ?? 'normal',
      correlationId: this.createCorrelationId(),
      causationChain: [sourceInstanceId],
      prompt: request.prompt,
      contextRefs: request.contextRefs,
      constraints: {
        readonly: request.readonly,
        deadlineMs: request.deadlineMs,
        idempotencyKey: request.idempotencyKey,
      },
    }
  }

  private createRetryEnvelope(originalEnvelope: WorkspaceEnvelope): WorkspaceEnvelope {
    const retryEnvelopeId = this.createEnvelopeId()
    const baseIdempotencyKey =
      originalEnvelope.constraints.idempotencyKey?.trim() || originalEnvelope.envelopeId

    return {
      ...originalEnvelope,
      envelopeId: retryEnvelopeId,
      correlationId: this.createCorrelationId(),
      causationChain: [...originalEnvelope.causationChain],
      contextRefs: [...originalEnvelope.contextRefs],
      constraints: {
        ...originalEnvelope.constraints,
        idempotencyKey: `${baseIdempotencyKey}:retry:${retryEnvelopeId}`,
      },
    }
  }

  private isRetryableEnvelopeResult(result: Nullable<WorkspaceEnvelopeResult>): boolean {
    switch (result?.status) {
      case WorkspaceEnvelopeStatus.Failed:
      case WorkspaceEnvelopeStatus.Timeout:
      case WorkspaceEnvelopeStatus.Rejected:
      case WorkspaceEnvelopeStatus.Cancelled:
        return true
      case WorkspaceEnvelopeStatus.Accepted:
      case WorkspaceEnvelopeStatus.Running:
      case WorkspaceEnvelopeStatus.Completed:
      case undefined:
        return false
    }
  }

  private createEnvelopeMissingRetryResult(envelopeId: string): WorkspaceEnvelopeResult {
    return {
      envelopeId,
      correlationId: envelopeId,
      status: WorkspaceEnvelopeStatus.Rejected,
      summary: 'Workspace envelope cannot be retried because it is not known.',
      artifacts: [],
      error: {
        code: 'workspace-envelope-missing',
        message: 'Workspace envelope cannot be retried because it is not known.',
      },
    }
  }

  private createCancelledResult(envelopeId: string, reason: string): WorkspaceEnvelopeResult {
    const envelope = this.ledger.getEnvelope(envelopeId)
    if (envelope)
      return createWorkspaceEnvelopeResult({
        envelope,
        status: WorkspaceEnvelopeStatus.Cancelled,
        summary: reason,
        code: 'cancelled',
        message: reason,
      })
    return this.createDetachedCancelledResult(envelopeId, reason)
  }

  private createDetachedCancelledResult(
    envelopeId: string,
    reason: string
  ): WorkspaceEnvelopeResult {
    const envelope = this.ledger.getEnvelope(envelopeId)
    return {
      envelopeId,
      correlationId: envelope?.correlationId ?? envelopeId,
      status: WorkspaceEnvelopeStatus.Cancelled,
      summary: reason,
      artifacts: [],
      error: {
        code: 'cancelled',
        message: reason,
      },
    }
  }

  private validateWriteDelegate(
    envelope: WorkspaceEnvelope,
    targetInstance: WorkspaceInstance
  ): Nullable<WorkspaceEnvelopeResult> {
    const reject = (code: string, message: string): WorkspaceEnvelopeResult =>
      createWorkspaceEnvelopeResult({
        envelope,
        status: WorkspaceEnvelopeStatus.Rejected,
        summary: message,
        code,
        message,
      })

    if (getSpaceDescriptor(targetInstance.spaceKind).binding !== 'root')
      return reject(
        'write-target-not-project',
        'Write delegates require a project workspace instance.'
      )
    if (!targetInstance.root)
      return reject(
        'write-target-missing-root',
        'Write delegates require the target instance to have a workspace root.'
      )
    return null
  }

  private resumeInstanceForWork(instanceId: string): void {
    this.cancelIdleSuspendForInstance(instanceId)
    const instance = this.registry.getInstance(instanceId)
    if (instance?.status === WorkspaceInstanceStatus.Suspended) {
      this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Idle)
    }
  }

  private scheduleIdleSuspendForInstance(instanceId: string): void {
    this.cancelIdleSuspendForInstance(instanceId)
    const instance = this.registry.getInstance(instanceId)
    const run = this.registry.getAgentRunForInstance(instanceId)
    if (!instance || !run) return
    if (run.runKind !== 'background') return
    if (instance.status !== WorkspaceInstanceStatus.Idle) return

    const cancel = this.scheduleIdleSuspend(() => {
      this.idleSuspendTimers.delete(instanceId)
      const current = this.registry.getInstance(instanceId)
      if (!current || current.status !== WorkspaceInstanceStatus.Idle) return
      this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Suspended)
    }, this.idleSuspendMs)
    this.idleSuspendTimers.set(instanceId, cancel)
  }

  private cancelIdleSuspendForInstance(instanceId: string): void {
    const cancel = this.idleSuspendTimers.get(instanceId)
    if (!cancel) return
    this.idleSuspendTimers.delete(instanceId)
    cancel()
  }

  private createExecutionBridgeUnavailableResult(
    envelope: WorkspaceEnvelope
  ): WorkspaceEnvelopeResult {
    return createWorkspaceEnvelopeResult({
      envelope,
      status: WorkspaceEnvelopeStatus.Failed,
      summary: 'Workspace crew execution bridge is unavailable.',
      code: 'execution-bridge-unavailable',
      message: 'Workspace crew execution bridge is unavailable.',
    })
  }

  private createStableId(prefix: string): string {
    const id = `${prefix}-${this.nextId}`
    this.nextId += 1
    return id
  }

  private static createDefaultScheduler(
    name: string
  ): (callback: () => void, delayMs: number) => () => void {
    return (callback, delayMs) => {
      const timers = new TimerScope({ name: `WorkspaceCrewRuntime.${name}` })
      const lease = timers.after(
        delayMs,
        () => {
          try {
            callback()
          } finally {
            timers.dispose()
          }
        },
        { label: `workspace-crew-${name}`, unref: true }
      )
      return () => {
        lease.cancel()
        timers.dispose()
      }
    }
  }
}

export { WorkspaceCrewRuntime }
export type {
  RegisterWorkspaceCrewInstanceInput,
  RetryWorkspaceCrewEnvelopeOptions,
  WorkspaceCrewRootService,
  WorkspaceCrewRuntimeOptions,
}
