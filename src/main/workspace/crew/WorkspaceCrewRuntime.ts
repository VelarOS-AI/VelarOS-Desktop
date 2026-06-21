import {
  createWorkspaceEnvelopeResult,
  WorkspaceCrewBroker,
  type WorkspaceEnvelope,
  type WorkspaceEnvelopeResult,
  WorkspaceEnvelopeStatus,
  type WorkspaceInstance,
  WorkspaceInstanceRegistry,
  WorkspaceInstanceStatus,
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
    options?: { activeRootOverride?: LooseOptional<string> }
  ) => void
}


interface WorkspaceCrewRuntimeOptions {
  registry?: WorkspaceInstanceRegistry
  broker?: WorkspaceCrewBroker
  workspaceRootService?: WorkspaceCrewRootService
  executionBridge?: WorkspaceCrewExecutionBridge
  now?: () => number
  createEnvelopeId?: () => string
  createCorrelationId?: () => string
  /**
   * 注入式截止定时器。返回取消函数。默认走 `setTimeout`（unref，不阻塞退出），
   * 测试可注入受控实现来确定性触发委托超时。
   */
  scheduleDeadline?: (callback: () => void, delayMs: number) => () => void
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

class WorkspaceCrewRuntime {
  public readonly registry: WorkspaceInstanceRegistry
  public readonly broker: WorkspaceCrewBroker
  private readonly workspaceRootService: Nullable<WorkspaceCrewRootService>
  private executionBridge: Nullable<WorkspaceCrewExecutionBridge>
  private readonly now: () => number
  private readonly createEnvelopeId: () => string
  private readonly createCorrelationId: () => string
  private readonly scheduleDeadline: (callback: () => void, delayMs: number) => () => void
  private nextId = 1

  constructor(options: WorkspaceCrewRuntimeOptions = {}) {
    this.now = options.now ?? Date.now
    this.registry = options.registry ?? new WorkspaceInstanceRegistry({ now: this.now })
    this.broker = options.broker ?? new WorkspaceCrewBroker({
      registry: this.registry,
      now: this.now,
    })
    this.workspaceRootService = toNullable(options.workspaceRootService)
    this.executionBridge = toNullable(options.executionBridge)
    this.createEnvelopeId = options.createEnvelopeId ?? (() => this.createStableId('crew-env'))
    this.createCorrelationId =
      options.createCorrelationId ?? (() => this.createStableId('crew-correlation'))
    this.scheduleDeadline =
      options.scheduleDeadline ?? WorkspaceCrewRuntime.createDefaultDeadlineScheduler()
  }

  /**
   * 重新绑定本轮 turn 的执行桥。runtime 现在是 session 级长生命周期对象，但桥闭包捕获的
   * 是单个 turn 的 abortController/events/config——必须每轮刷新，否则后台委托会用到上一轮
   * 已失效的 turn 上下文。
   */
  public setExecutionBridge(bridge: Nullable<WorkspaceCrewExecutionBridge>): void {
    this.executionBridge = toNullable(bridge)
  }

  public hasInstance(instanceId: string): boolean {
    return !!this.registry.getInstance(instanceId)
  }

  public registerInstance(input: RegisterWorkspaceCrewInstanceInput): void {
    // 幂等：session 级 runtime 每轮都会被要求登记同一批工作区实例。已存在则跳过，避免
    // 覆盖其 status/run 投影（registry.registerInstance 会把状态重置回 idle、清 lastEnvelopeStatus）。
    if (this.hasInstance(input.instanceId)) return

    const laneSourceSessionId =
      input.laneSourceSessionId ??
      `${input.parentCrewSessionId}:workspace-lane:${input.instanceId}`
    const workspaceRoot = input.workspaceRoot?.trim() ? input.workspaceRoot : null

    if (workspaceRoot) {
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
      throw new AppError('VALIDATION', 'WorkspaceCrewRuntime Phase 1 only supports delegate.')
    }

    return this.submitFromInstance(sourceInstanceId, request)
  }

  public async submitFromInstance(
    sourceInstanceId: string,
    request: WorkspaceCrewEnvelopeRequest
  ): Promise<WorkspaceEnvelopeResult> {
    const sourceInstance = this.registry.getInstance(sourceInstanceId)
    const targetInstance = this.registry.getInstance(request.targetInstanceId)
    if (!sourceInstance || !targetInstance) {
      const envelope = this.createEnvelope(sourceInstanceId, request)
      const submitted = this.broker.submitEnvelope(envelope)
      return submitted.result
    }

    const envelope = this.createEnvelope(sourceInstanceId, request)

    // 写委托准入：必须落在有 root 的 project 实例上，且必须有写锁端口，否则直接拒，
    // 绝不在没有写锁仲裁的情况下让目标子 agent 改盘。
    if (!request.readonly) {
      const writeRejection = this.validateWriteDelegate(envelope, targetInstance)
      if (writeRejection) return writeRejection
    }

    if (!this.broker.markInstanceRunning(sourceInstanceId))
      return this.createBudgetRejectedResult(
        envelope,
        'Workspace crew running budget exhausted before envelope submission.'
      )

    const submitted = this.broker.submitEnvelope(envelope)
    if (submitted.kind !== 'accepted') {
      this.registry.setInstanceStatus(sourceInstance.instanceId, WorkspaceInstanceStatus.Idle)
      return submitted.result
    }

    if (request.verb === 'notify') {
      this.registry.setInstanceStatus(sourceInstance.instanceId, WorkspaceInstanceStatus.Idle)
      return submitted.result
    }

    this.broker.blockInstanceOnFuture(sourceInstanceId, envelope.envelopeId)

    const executionBridge = this.executionBridge
    if (!executionBridge) return submitted.result

    if (!this.broker.markInstanceRunning(targetInstance.instanceId)) {
      const rejected = this.broker.resolveEnvelope(
        envelope.envelopeId,
        this.createBudgetRejectedResult(
          envelope,
          'Workspace crew running budget exhausted before delegate execution.'
        )
      )
      this.registry.setInstanceStatus(sourceInstance.instanceId, WorkspaceInstanceStatus.Idle)
      return rejected
    }

    // 截止保护：活路径上同步 await bridge 没有"无开放式等待"保证——envelope 自己的
    // deadlineMs 必须在这里强制。超时即 abort 委托（级联取消目标子 agent，避免泄漏），
    // 并把 future 直接 resolve 成 timeout。resolveEnvelope 幂等，bridge 迟到的结果会被忽略。
    const deadlineAbort = new AbortController()
    const cancelDeadline = this.scheduleDeadline(() => {
      if (deadlineAbort.signal.aborted) return
      deadlineAbort.abort('crew-delegate-deadline-exceeded')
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
    }, request.deadlineMs)

    try {
      // 写委托在目标 root 的 workspace-mutate 写锁下串行——但锁由 SubAgentDispatcher 对带
      // writeScope 的子 agent 自动获取（见 SubAgentDispatcher.withWorkspaceMutateLease），
      // runtime 不再重复加锁，否则同 root/同 resourceKind 的二次获取会自冲突。
      const result = await executionBridge.runDelegate({
        envelope,
        sourceInstance,
        targetInstance,
        laneSourceSessionId: targetInstance.laneSourceSessionId,
        workspaceRoot: targetInstance.root,
        abortSignal: deadlineAbort.signal,
      })
      return this.broker.resolveEnvelope(envelope.envelopeId, result)
    } catch (error) {
      // bridge 抛错（含写锁冲突、被截止 abort 打断）→ 若已超时，resolveEnvelope 幂等返回
      // timeout；否则落 failed 终态，绝不把异常冒泡成请求方的开放式等待。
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
      cancelDeadline()
      this.registry.setInstanceStatus(sourceInstance.instanceId, WorkspaceInstanceStatus.Idle)
      this.registry.setInstanceStatus(targetInstance.instanceId, WorkspaceInstanceStatus.Idle)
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

  private createStableId(prefix: string): string {
    const id = `${prefix}-${this.nextId}`
    this.nextId += 1
    return id
  }
}

export { WorkspaceCrewRuntime }
export type {
  RegisterWorkspaceCrewInstanceInput,
  WorkspaceCrewRootService,
  WorkspaceCrewRuntimeOptions,
}
