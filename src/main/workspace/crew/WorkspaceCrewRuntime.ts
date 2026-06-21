import {
  type AgentRunRecord,
  createWorkspaceEnvelopeResult,
  type CrewDebugSnapshot,
  WorkspaceCrewBroker,
  type WorkspaceCrewDebugEvent,
  type WorkspaceCrewDebugScope,
  type WorkspaceEnvelope,
  type WorkspaceEnvelopeResult,
  WorkspaceEnvelopeStatus,
  type WorkspaceInstance,
  WorkspaceInstanceRegistry,
  WorkspaceInstanceStatus,
  WorkspaceRunStatus,
} from '@velaros/agent-runtime'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { WorkspaceCrewExecutionBridge } from './WorkspaceCrewExecutionBridge'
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
  broker?: WorkspaceCrewBroker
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
  cancelDeadline: () => void
  markSettled?: () => void
}

class WorkspaceCrewRuntime {
  public readonly registry: WorkspaceInstanceRegistry
  public readonly broker: WorkspaceCrewBroker
  private readonly workspaceRootService: Nullable<WorkspaceCrewRootService>
  private executionBridge: Nullable<WorkspaceCrewExecutionBridge>
  private readonly now: () => number
  private readonly createEnvelopeId: () => string
  private readonly createCorrelationId: () => string
  private readonly scheduleDeadline: (callback: () => void, delayMs: number) => () => void
  private readonly idleSuspendMs: number
  private readonly scheduleIdleSuspend: (callback: () => void, delayMs: number) => () => void
  private readonly inFlightDelegates = new Map<string, InFlightWorkspaceCrewDelegate>()
  private readonly deadlineTimersByEnvelopeId = new Map<string, () => void>()
  private readonly idleSuspendTimers = new Map<string, () => void>()
  private readonly unsubscribeDebugEvents: Nullable<() => void>
  private nextId = 1

  constructor(options: WorkspaceCrewRuntimeOptions = {}) {
    this.now = options.now ?? Date.now
    this.registry = options.registry ?? new WorkspaceInstanceRegistry({ now: this.now })
    this.broker = options.broker ?? new WorkspaceCrewBroker({
      registry: this.registry,
      now: this.now,
    })
    this.unsubscribeDebugEvents = options.onDebugEvent
      ? this.broker.subscribeDebugEvents(options.onDebugEvent)
      : null
    this.workspaceRootService = toNullable(options.workspaceRootService)
    this.executionBridge = toNullable(options.executionBridge)
    this.createEnvelopeId = options.createEnvelopeId ?? (() => this.createStableId('crew-env'))
    this.createCorrelationId =
      options.createCorrelationId ?? (() => this.createStableId('crew-correlation'))
    this.scheduleDeadline =
      options.scheduleDeadline ?? WorkspaceCrewRuntime.createDefaultDeadlineScheduler()
    this.idleSuspendMs = options.idleSuspendMs ?? 5 * 60_000
    this.scheduleIdleSuspend =
      options.scheduleIdleSuspend ?? WorkspaceCrewRuntime.createDefaultIdleSuspendScheduler()
  }

  /**
   * 重新绑定本轮 turn 的执行桥。runtime 现在是 session 级长生命周期对象，但桥闭包捕获的
   * 是单个 turn 的 abortController/events/config——必须每轮刷新，否则后台委托会用到上一轮
   * 已失效的 turn 上下文。
   */
  public setExecutionBridge(bridge: Nullable<WorkspaceCrewExecutionBridge>): void {
    this.executionBridge = toNullable(bridge)
  }

  public dispose(): void {
    for (const inFlight of this.inFlightDelegates.values()) {
      this.abortInFlightDelegate(inFlight, 'Workspace crew runtime disposed.')
    }
    this.inFlightDelegates.clear()
    for (const cancel of this.deadlineTimersByEnvelopeId.values()) {
      cancel()
    }
    this.deadlineTimersByEnvelopeId.clear()
    for (const cancel of this.idleSuspendTimers.values()) {
      cancel()
    }
    this.idleSuspendTimers.clear()
    this.unsubscribeDebugEvents?.()
    this.executionBridge = null
  }

  public hasInstance(instanceId: string): boolean {
    return !!this.registry.getInstance(instanceId)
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
    return this.broker.buildDebugSnapshot(parentCrewSessionId, selectedScope, {
      idleSuspendPendingCount,
    })
  }

  public registerInstance(input: RegisterWorkspaceCrewInstanceInput): void {
    // 幂等：session 级 runtime 每轮都会被要求登记同一批工作区实例。已存在则跳过，避免
    // 覆盖其 status/run 投影（registry.registerInstance 会把状态重置回 idle、清 lastEnvelopeStatus）。
    if (this.hasInstance(input.instanceId)) return

    const laneSourceSessionId =
      input.laneSourceSessionId ??
      `${input.parentCrewSessionId}:workspace-lane:${input.instanceId}`
    const workspaceRoot = input.workspaceRoot?.trim() ? input.workspaceRoot : null

    if (input.spaceKind === WorkspaceSpaceKind.Browser) {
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

  public createToolContext(instanceId: string, principal: boolean): {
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
    else this.cancelEnvelopeDeadline(envelopeId)
    return this.broker.cancelEnvelope(envelopeId, reason)
  }

  public cancelInstance(
    instanceId: string,
    reason = 'Workspace instance cancelled.'
  ): WorkspaceEnvelopeResult[] {
    for (const inFlight of this.inFlightDelegates.values()) {
      if (inFlight.fromInstanceId !== instanceId && inFlight.toInstanceId !== instanceId) continue
      this.abortInFlightDelegate(inFlight, reason)
    }
    const cancelled = this.broker.cancelInstance(instanceId, reason)
    for (const result of cancelled) {
      this.cancelEnvelopeDeadline(result.envelopeId)
    }
    return cancelled
  }

  public async retryEnvelope(
    envelopeId: string,
    options: RetryWorkspaceCrewEnvelopeOptions = {}
  ): Promise<WorkspaceEnvelopeResult> {
    const originalEnvelope = this.broker.getEnvelope(envelopeId)
    if (!originalEnvelope) return this.createEnvelopeMissingRetryResult(envelopeId)

    const originalResult = this.broker.getEnvelopeResult(envelopeId)
    if (!this.isRetryableEnvelopeResult(originalResult))
      return createWorkspaceEnvelopeResult({
        envelope: originalEnvelope,
        status: WorkspaceEnvelopeStatus.Rejected,
        summary: 'Workspace envelope is not retryable.',
        code: 'workspace-envelope-not-retryable',
        message: 'Only failed, timed out, rejected, or cancelled workspace envelopes can be retried.',
      })

    const retryEnvelope = this.createRetryEnvelope(originalEnvelope)
    const sourceInstance = this.registry.getInstance(originalEnvelope.fromInstanceId)
    const targetInstance = this.registry.getInstance(originalEnvelope.toInstanceId)
    const instance = targetInstance ?? sourceInstance
    if (instance) {
      this.broker.recordDebugEvent({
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

    if (activeInFlightInstanceIds.size === 0) return this.registry.reconcileOrphanLanes(parentCrewSessionId)

    const reconciled: AgentRunRecord[] = []
    for (const instance of this.registry.listInstancesByCrew(parentCrewSessionId)) {
      if (activeInFlightInstanceIds.has(instance.instanceId)) continue
      if (
        instance.status !== WorkspaceInstanceStatus.Running &&
        instance.status !== WorkspaceInstanceStatus.Blocked
      ) continue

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
      const submitted = this.broker.submitEnvelope(envelope)
      return submitted.result
    }

    // 写委托准入：必须落在有 root 的 project 实例上；具体 workspace-mutate
    // 写锁由目标 edit sub-agent 在 SubAgentDispatcher 内统一获取。
    if (!envelope.constraints.readonly) {
      const writeRejection = this.validateWriteDelegate(envelope, targetInstance)
      if (writeRejection) return writeRejection
    }

    this.resumeInstanceForWork(envelope.fromInstanceId)
    if (!this.broker.markInstanceRunning(envelope.fromInstanceId)) {
      this.scheduleIdleSuspendForInstance(envelope.fromInstanceId)
      return this.createBudgetRejectedResult(
        envelope,
        'Workspace crew running budget exhausted before envelope submission.'
      )
    }

    const submitted = this.broker.submitEnvelope(envelope)
    if (submitted.kind === 'duplicate' && submitted.future) {
      this.broker.blockInstanceOnFuture(envelope.fromInstanceId, submitted.existingEnvelopeId)
      try {
        return await submitted.future.promise
      } finally {
        this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
      }
    }
    if (submitted.kind !== 'accepted') {
      this.resetInstanceToIdleAfterDelegate(sourceInstance.instanceId)
      return submitted.result
    }
    this.scheduleEnvelopeDeadline(envelope)

    if (envelope.verb === 'notify') {
      this.resetInstanceToIdleAfterDelegate(sourceInstance.instanceId)
      if (!this.executionBridge) {
        this.cancelEnvelopeDeadline(envelope.envelopeId)
        return this.broker.resolveEnvelope(
          envelope.envelopeId,
          this.createExecutionBridgeUnavailableResult(envelope)
        )
      }
      this.pumpMailboxForInstance(targetInstance.instanceId)
      return submitted.result
    }

    this.broker.blockInstanceOnFuture(envelope.fromInstanceId, envelope.envelopeId)

    if (!this.executionBridge) {
      this.cancelEnvelopeDeadline(envelope.envelopeId)
      return this.broker.resolveEnvelope(
        envelope.envelopeId,
        this.createExecutionBridgeUnavailableResult(envelope)
      )
    }

    this.pumpMailboxForInstance(targetInstance.instanceId)
    try {
      return submitted.future ? await submitted.future.promise : submitted.result
    } finally {
      this.scheduleIdleSuspendForInstance(sourceInstance.instanceId)
    }
  }

  private static createDefaultDeadlineScheduler(): (
    callback: () => void,
    delayMs: number
  ) => () => void {
    return (callback, delayMs) => {
      const timers = new TimerScope({ name: 'WorkspaceCrewRuntime.delegateDeadline' })
      const lease = timers.after(
        delayMs,
        () => {
          try {
            callback()
          } finally {
            timers.dispose()
          }
        },
        { label: 'workspace-crew-delegate-deadline', unref: true }
      )
      return () => {
        lease.cancel()
        timers.dispose()
      }
    }
  }

  private static createDefaultIdleSuspendScheduler(): (
    callback: () => void,
    delayMs: number
  ) => () => void {
    return (callback, delayMs) => {
      const timers = new TimerScope({ name: 'WorkspaceCrewRuntime.idleSuspend' })
      const lease = timers.after(
        delayMs,
        () => {
          try {
            callback()
          } finally {
            timers.dispose()
          }
        },
        { label: 'workspace-crew-idle-suspend', unref: true }
      )
      return () => {
        lease.cancel()
        timers.dispose()
      }
    }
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

    if (targetInstance.spaceKind !== WorkspaceSpaceKind.Project)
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

  private pumpMailboxForInstance(instanceId: string): void {
    const executionBridge = this.executionBridge
    if (!executionBridge) return

    while (true) {
      this.resumeInstanceForWork(instanceId)
      const started = this.broker.startNextEnvelopeForInstance(instanceId)
      if (started.kind !== 'started') {
        this.scheduleIdleSuspendForInstance(instanceId)
        return
      }
      this.startEnvelopeExecution(started.envelope, executionBridge)
    }
  }

  private startEnvelopeExecution(
    envelope: WorkspaceEnvelope,
    executionBridge: WorkspaceCrewExecutionBridge
  ): void {
    const sourceInstance = this.registry.getInstance(envelope.fromInstanceId)
    const targetInstance = this.registry.getInstance(envelope.toInstanceId)
    if (!sourceInstance || !targetInstance) {
      this.broker.resolveEnvelope(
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

    const deadlineAbort = new AbortController()
    let settled = false
    const settleOnce = (): boolean => {
      if (settled) return false
      settled = true
      return true
    }
    const inFlight: InFlightWorkspaceCrewDelegate = {
      envelopeId: envelope.envelopeId,
      fromInstanceId: sourceInstance.instanceId,
      toInstanceId: targetInstance.instanceId,
      abortController: deadlineAbort,
      cancelDeadline: () => this.cancelEnvelopeDeadline(envelope.envelopeId),
      markSettled: () => {
        settled = true
      },
    }
    this.inFlightDelegates.set(envelope.envelopeId, inFlight)

    void (async () => {
      try {
        const result = await executionBridge.runDelegate({
          envelope,
          sourceInstance,
          targetInstance,
          laneSourceSessionId: targetInstance.laneSourceSessionId,
          workspaceRoot: targetInstance.root,
          abortSignal: deadlineAbort.signal,
        })
        if (settleOnce()) this.broker.resolveEnvelope(envelope.envelopeId, result)
      } catch (error) {
        if (!settleOnce()) return
        return this.broker.resolveEnvelope(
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
        this.cancelEnvelopeDeadline(envelope.envelopeId)
        this.inFlightDelegates.delete(envelope.envelopeId)
        this.resetInstanceToIdleAfterDelegate(targetInstance.instanceId)
        this.pumpMailboxForInstance(targetInstance.instanceId)
      }
    })()
  }

  private abortInFlightDelegate(inFlight: InFlightWorkspaceCrewDelegate, reason: string): void {
    inFlight.cancelDeadline()
    inFlight.markSettled?.()
    if (!inFlight.abortController.signal.aborted) inFlight.abortController.abort(reason)
  }

  private scheduleEnvelopeDeadline(envelope: WorkspaceEnvelope): void {
    if (!envelope.constraints.deadlineMs) return
    if (this.deadlineTimersByEnvelopeId.has(envelope.envelopeId)) return
    const cancel = this.scheduleDeadline(() => {
      this.deadlineTimersByEnvelopeId.delete(envelope.envelopeId)
      const inFlight = this.inFlightDelegates.get(envelope.envelopeId)
      if (inFlight) this.abortInFlightDelegate(inFlight, 'crew-delegate-deadline-exceeded')
      this.broker.resolveEnvelope(
        envelope.envelopeId,
        createWorkspaceEnvelopeResult({
          envelope,
          status: WorkspaceEnvelopeStatus.Timeout,
          summary: 'Workspace delegate exceeded its envelope deadline.',
          code: 'deadline-timeout',
          message: 'Workspace delegate exceeded its envelope deadline.',
        })
      )
      this.pumpMailboxForInstance(envelope.toInstanceId)
    }, envelope.constraints.deadlineMs)
    this.deadlineTimersByEnvelopeId.set(envelope.envelopeId, cancel)
  }

  private cancelEnvelopeDeadline(envelopeId: string): void {
    const cancel = this.deadlineTimersByEnvelopeId.get(envelopeId)
    if (!cancel) return
    this.deadlineTimersByEnvelopeId.delete(envelopeId)
    cancel()
  }

  private resumeInstanceForWork(instanceId: string): void {
    this.cancelIdleSuspendForInstance(instanceId)
    const instance = this.registry.getInstance(instanceId)
    if (instance?.status === WorkspaceInstanceStatus.Suspended) {
      this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Idle)
    }
  }

  private resetInstanceToIdleAfterDelegate(instanceId: string): void {
    const instance = this.registry.getInstance(instanceId)
    if (!instance || instance.status === WorkspaceInstanceStatus.Suspended) return
    const remainingWorkerCount = this.broker.releaseInstanceRunning(instanceId)
    if (remainingWorkerCount > 0) return
    this.registry.setInstanceStatus(instanceId, WorkspaceInstanceStatus.Idle)
    this.scheduleIdleSuspendForInstance(instanceId)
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

  private createBudgetRejectedResult(
    envelope: WorkspaceEnvelope,
    summary: string
  ): WorkspaceEnvelopeResult {
    return createWorkspaceEnvelopeResult({
      envelope,
      status: WorkspaceEnvelopeStatus.Rejected,
      summary,
      code: 'running-budget-exhausted',
      message: summary,
    })
  }

  private createExecutionBridgeUnavailableResult(envelope: WorkspaceEnvelope): WorkspaceEnvelopeResult {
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
}

export { WorkspaceCrewRuntime }
export type {
  RegisterWorkspaceCrewInstanceInput,
  RetryWorkspaceCrewEnvelopeOptions,
  WorkspaceCrewRootService,
  WorkspaceCrewRuntimeOptions,
}
