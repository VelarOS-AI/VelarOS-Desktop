// 域：外部引擎执行协调器。它是 ChatExecutionCoordinator 的同级兄弟，不进入 Solo 执行路。
//
// 同样继承三条不变量：一条 chatStreamProtocol 流、一次发送一次 run、中止/失败也走完终态帧。
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  ChatFolderRegistryEntry,
  ExecutionHasPendingInteractionResult,
  ExecutionResolveConfirmationRequest,
} from '@velaros-ai/core/types'
import { ChatRuntimeEvents } from '@velaros-ai/core/types'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { BrowserWindow } from 'electron'

import {
  type EngineSessionService,
  getEngineSessionService,
} from '../agent/engines/EngineSessionService'
import type { EngineStreamItem } from '../agent/engines/types'

import type { ChatStreamBridge } from './StreamBridge'

export type EngineExecutionBinding = NonNullable<ChatFolderRegistryEntry['executionBinding']>
export type EngineStreamBridge = Pick<
  ChatStreamBridge,
  'handleEvent' | 'handleExecutionState'
>
export type EngineStreamBridgeFactory = (
  window: BrowserWindow,
  sourceSessionId: string
) => EngineStreamBridge

interface ActiveEngineRun {
  bridge: EngineStreamBridge
  abortController: AbortController
  promise: Promise<void>
}

export interface EngineBoundSessionRegistry {
  listEngineMemberSessionIds(): Promise<string[]>
}

/**
 * 启用门关闭/启动清场共用的收敛事务。枚举失败时仍先终止已知活跃 driver，再把权威源错误上抛。
 */
export async function convergeDisabledEngineRuntime(
  registry: EngineBoundSessionRegistry,
  coordinator: EngineExecutionCoordinator
): Promise<void> {
  try {
    const boundSessionIds = await registry.listEngineMemberSessionIds()
    await coordinator.disable(boundSessionIds)
  } catch (error) {
    await coordinator.disable()
    throw error
  }
}

export class EngineExecutionCoordinator {
  private readonly activeRuns = new Map<string, ActiveEngineRun>()
  private readonly reattachingSessions = new Set<string>()

  constructor(
    private readonly service: EngineSessionService = getEngineSessionService(),
    private readonly isEnabled: () => boolean = () => false,
    private readonly createStreamBridge?: EngineStreamBridgeFactory
  ) {}

  public async run(
    window: BrowserWindow,
    input: {
      sessionId: string
      binding: EngineExecutionBinding
      prompt: string
    }
  ): Promise<void> {
    if (!this.isEnabled())
      throw new AppError('UNAVAILABLE', '外部 Agent 引擎当前未启用。')
    if (this.activeRuns.has(input.sessionId))
      throw new AppError('CONFLICT', '该引擎会话已有一轮在执行。')

    const abortController = new AbortController()
    const bridge = this.requireStreamBridge(window, input.sessionId)
    const active: ActiveEngineRun = {
      bridge,
      abortController,
      promise: Promise.resolve(),
    }
    this.activeRuns.set(input.sessionId, active)
    active.promise = this.consumeRun(bridge, input, abortController)
    await active.promise
  }

  /**
   * 重启恢复入口。只有 WAL 仍有 running/orphaned 轮时才起流；Codex 可续批，Claude
   * 只补收持久化结果后 fail-closed aborted。
   */
  public async ensureReattached(
    window: BrowserWindow,
    sessionId: string,
    binding: EngineExecutionBinding
  ): Promise<void> {
    if (
      !this.isEnabled() ||
      this.activeRuns.has(sessionId) ||
      this.reattachingSessions.has(sessionId)
    )
      return
    this.reattachingSessions.add(sessionId)
    try {
      // 必须先清旧 resolver 的 WAL 卡，再允许 pending 查询返回；只有 Codex 原生重发能重新落卡。
      const orphaned = await this.service.prepareReattach(sessionId)
      if (!orphaned || this.activeRuns.has(sessionId)) return

      const abortController = new AbortController()
      const bridge = this.requireStreamBridge(window, sessionId)
      const active: ActiveEngineRun = {
        bridge,
        abortController,
        promise: Promise.resolve(),
      }
      this.activeRuns.set(sessionId, active)
      active.promise = this.consumeReattach(bridge, sessionId, binding, abortController)
      void active.promise
      // 只等原生协议重发审批或恢复很快收尾；绝不把 pending 查询挂到整轮结束。
      for (let attempt = 0; attempt < 40; attempt += 1) {
        if ((await this.service.listPendingApprovals(sessionId)).length > 0) return
        if (!this.activeRuns.has(sessionId)) return
        await TimerScope.sleep(50, { label: 'EngineExecutionCoordinator.reattachApproval' })
      }
    } finally {
      this.reattachingSessions.delete(sessionId)
    }
  }

  public async resolveConfirmation(
    payload: ExecutionResolveConfirmationRequest
  ): Promise<void> {
    const pending = await this.service.listPendingApprovals(payload.sessionId)
    if (pending.length !== 1)
      throw new AppError(
        'CONFLICT',
        pending.length === 0
          ? '该引擎会话没有可处理的挂起审批。'
          : '该引擎会话存在多条挂起审批，拒绝猜测要批准哪一条。',
        undefined,
        { sessionId: payload.sessionId, pendingCount: pending.length }
      )
    const [approval] = pending
    await this.service.approve(payload.sessionId, approval.turnSeq, approval.approvalId, {
      approved: payload.approved,
      message: toNullable(payload.rejectionMessage),
    })
    const active = this.activeRuns.get(payload.sessionId)
    active?.bridge.handleExecutionState(ChatRuntimeEvents.phase('executing'))
  }

  public async pendingInteraction(
    sessionId: string,
    kind: 'confirmation' | 'input'
  ): Promise<ExecutionHasPendingInteractionResult> {
    if (kind === 'input') return { available: false }
    const pending = await this.service.listPendingApprovals(sessionId)
    if (pending.length === 0) return { available: false }
    const approval = pending[0]
    return {
      available: true,
      interaction: {
        kind: 'confirmation',
        executionId: sessionId,
        message: this.approvalMessage(approval.title, approval.detail),
      },
    }
  }

  /** 给既有 hook/runtime-status 门面投影同形状状态，查询 engine 会话时不误入 Solo 控制器。 */
  public async runtimeStatus(sessionId: string): Promise<{
    hasPendingConfirmation: boolean
    hasPendingInput: boolean
    running: boolean
    pendingPrompt: boolean
    cancelRequested: boolean
    cancellable: boolean
    queuedInputs: number
    backgroundJobs: number
  }> {
    const active = this.activeRuns.get(sessionId)
    const hasPendingConfirmation =
      (await this.service.listPendingApprovals(sessionId)).length > 0
    const running = !!active || this.service.isRunning(sessionId)
    const cancelRequested = !!active?.abortController.signal.aborted
    return {
      hasPendingConfirmation,
      hasPendingInput: false,
      running,
      pendingPrompt: hasPendingConfirmation,
      cancelRequested,
      cancellable: running || hasPendingConfirmation,
      queuedInputs: 0,
      backgroundJobs: 0,
    }
  }

  public async cancel(sessionId: string): Promise<boolean> {
    const active = this.activeRuns.get(sessionId)
    active?.abortController.abort()
    await this.service.cancel(sessionId)
    return !!active
  }

  /** 关门净退场：先中止并等待每条流发完 aborted 终态，再释放 driver。 */
  public async disable(boundSessionIds: readonly string[] = []): Promise<void> {
    const runs = [...this.activeRuns.entries()]
    const sessionIds = new Set([
      ...boundSessionIds,
      ...runs.map(([sessionId]) => sessionId),
      ...this.service.listSessionIds(),
    ])
    for (const [, run] of runs) {
      run.abortController.abort()
    }
    // 一条方言的 cancel 失败不能阻断其他会话收尾；abort signal 仍会推动各自生成器退出。
    await Promise.allSettled(
      [...sessionIds].map((sessionId) => this.service.cancel(sessionId))
    )
    await Promise.allSettled(runs.map(([, run]) => run.promise))
    await Promise.allSettled(
      [...sessionIds].map((sessionId) => this.service.release(sessionId))
    )
  }

  private async consumeRun(
    bridge: EngineStreamBridge,
    input: {
      sessionId: string
      binding: EngineExecutionBinding
      prompt: string
    },
    abortController: AbortController
  ): Promise<void> {
    bridge.handleExecutionState(ChatRuntimeEvents.turnStart(1))
    try {
      for await (const item of this.service.run({
        velarSessionId: input.sessionId,
        engineId: input.binding.engineId,
        prompt: input.prompt,
        workspaceRoot: input.binding.workspaceRoot,
        signal: abortController.signal,
      })) {
        this.bridgeItem(bridge, input.sessionId, item)
      }
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      bridge.handleExecutionState(
        abortController.signal.aborted
          ? ChatRuntimeEvents.aborted('运行已中止。', undefined, 'EXECUTION_ABORTED')
          : ChatRuntimeEvents.done()
      )
    } catch (error) {
      const appError = AppError.from(error)
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      bridge.handleExecutionState(
        abortController.signal.aborted || appError.code === 'EXECUTION_ABORTED'
          ? ChatRuntimeEvents.aborted(
              appError.message || '运行已中止。',
              undefined,
              'EXECUTION_ABORTED'
            )
          : ChatRuntimeEvents.error(appError.message, appError.code, appError.context)
      )
    } finally {
      this.activeRuns.delete(input.sessionId)
    }
  }

  private async consumeReattach(
    bridge: EngineStreamBridge,
    sessionId: string,
    binding: EngineExecutionBinding,
    abortController: AbortController
  ): Promise<void> {
    bridge.handleExecutionState(ChatRuntimeEvents.turnStart(1))
    try {
      for await (const item of this.service.reattach({
        velarSessionId: sessionId,
        workspaceRoot: binding.workspaceRoot,
        signal: abortController.signal,
      })) {
        this.bridgeItem(bridge, sessionId, item)
      }
      const latest = await this.service.getLatestTurn(sessionId)
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      if (latest?.state === 'completed') bridge.handleExecutionState(ChatRuntimeEvents.done())
      else if (latest?.state === 'failed')
        bridge.handleExecutionState(
          ChatRuntimeEvents.error('外部引擎恢复失败。', 'EXECUTION_FAILED')
        )
      else
        bridge.handleExecutionState(
          ChatRuntimeEvents.aborted(
            '上一轮已中断，请重新发送。',
            undefined,
            'EXECUTION_ABORTED'
          )
        )
    } catch (error) {
      const appError = AppError.from(error)
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      bridge.handleExecutionState(
        abortController.signal.aborted
          ? ChatRuntimeEvents.aborted('运行已中止。', undefined, 'EXECUTION_ABORTED')
          : ChatRuntimeEvents.error(appError.message, appError.code, appError.context)
      )
    } finally {
      this.activeRuns.delete(sessionId)
    }
  }

  private bridgeItem(
    bridge: EngineStreamBridge,
    sessionId: string,
    item: EngineStreamItem
  ): void {
    if (!('type' in item)) {
      bridge.handleExecutionState(
        ChatRuntimeEvents.awaitingConfirmation(
          sessionId,
          this.approvalMessage(item.approval.title, item.approval.detail)
        )
      )
      return
    }
    const { seq: _seq, ...event } = item
    bridge.handleEvent(event)
  }

  private approvalMessage(title: string, detail: Nullable<string>): string {
    return detail ? `${title}\n\n${detail}` : title
  }

  private requireStreamBridge(
    window: BrowserWindow,
    sourceSessionId: string
  ): EngineStreamBridge {
    if (!this.createStreamBridge)
      throw new AppError('INVARIANT', 'EngineExecutionCoordinator 缺少 chat stream bridge factory。')
    return this.createStreamBridge(window, sourceSessionId)
  }
}
