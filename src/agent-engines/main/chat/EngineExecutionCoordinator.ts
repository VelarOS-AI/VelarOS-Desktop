import type { SessionExecutionStatus } from '../../../main/platform/domain/types/ConversationTypes'
import { userFacingError } from '@shared/errors/UserFacingError'
// 域：外部引擎执行协调器。按会话 execution binding 调用外部引擎运行时。
//
// 同样继承三条不变量：一条 chatStreamProtocol 流、一次发送一次 run、中止/失败也走完终态帧。
import { randomUUID } from 'node:crypto'

import type {
  ExecutionSpanScopeFactory,
  ExecutionSpanStatus,
  RunSpanScope,
  ToolSpanHandle,
  TurnSpanScope,
} from '@velaros-ai/agent'
import type {
  AppLocale,
  ExecutionHasPendingInteractionResult,
  ExecutionProvideInputRequest,
  ExecutionResolveConfirmationRequest,
} from '@velaros-ai/agent/protocol'
import { ChatRuntimeEvents } from '@velaros-ai/agent/protocol'
import { isString, Log, toNullable } from '@velaros-ai/core'
import { isEngineRunUnconfirmedError } from '../runtime/EngineStopConfirmation'

import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { BrowserWindow } from 'electron'

import type { ChatStreamBridge } from '../../../main/platform/adapters/ipc/ChatStreamBridge'
import type { ChatFolderExecutionBindingRecord } from '../../../shared/chat/folderExecutionBinding'
import {
  resolveEngineErrorMessage,
  resolveEngineLocalizedText,
} from '../runtime/engineLocalizedText'
import { type EngineSessionService, getEngineSessionService } from '../runtime/EngineSessionService'
import type { EngineLocalizedText, EngineStreamItem, EngineTurnOverrides } from '../runtime/types'

export type EngineExecutionBinding = ChatFolderExecutionBindingRecord
export type EngineStreamBridge = Pick<ChatStreamBridge, 'handleEvent' | 'handleExecutionState'>
type EngineStreamBridgeFactory = (
  window: BrowserWindow,
  sourceSessionId: string,
  onRecoveryFailure: (error: unknown) => void
) => EngineStreamBridge

async function preparePrompt(
  prompt: string | ((signal: AbortSignal) => Promise<string>),
  signal: AbortSignal
): Promise<string> {
  signal.throwIfAborted()
  if (isString(prompt)) return prompt
  let onAbort: () => void = () => {}
  try {
    return await Promise.race([
      prompt(signal),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        if (signal.aborted) onAbort()
      }),
    ])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

function externalToolCategory(toolName: string): Nullable<string> {
  if (toolName === 'apply_patch' || toolName === 'project:edit') return 'project-changes'
  if (toolName === 'command_execution' || toolName === 'project:run') return 'project-execution'
  return null
}

/** 把外部引擎的事件流接进与 Solo 相同的只追加执行账本。 */
class EngineRunSpanObservation {
  private readonly runScope: Nullable<RunSpanScope>
  private readonly turnScope: Nullable<TurnSpanScope>
  private readonly toolSpans = new Map<string, ToolSpanHandle>()
  private ended = false

  constructor(
    factory: LooseOptional<ExecutionSpanScopeFactory>,
    input: {
      sessionId: string
      rootInputId?: Nullable<string>
      engineId: string
      model: Nullable<string>
      reattach: boolean
    }
  ) {
    this.runScope =
      factory?.beginRun({
        runId: randomUUID(),
        sessionId: input.sessionId,
        rootInputId: input.rootInputId ?? null,
        agentName: input.engineId,
        dispatchSource: input.reattach ? 'external-engine-reattach' : 'external-engine',
      }) ?? null
    this.turnScope =
      this.runScope?.beginTurn({ turn: 1, roleId: input.engineId, model: input.model }) ?? null
  }

  public observe(item: EngineStreamItem): void {
    if (!('type' in item) || !this.turnScope) return
    if (item.type === 'tool-start') {
      // 重复的 tool-start 是引擎 / 协议缺陷：先以错误结束前一个 span，让账本把问题暴露出来。
      this.toolSpans.get(item.toolCallId)?.end({
        status: 'error',
        errorCode: 'ENGINE_DUPLICATE_TOOL_START',
      })
      const handle = this.turnScope.beginToolSpan({
        toolCallId: item.toolCallId,
        toolName: item.toolName,
        toolCategoryId: externalToolCategory(item.toolName),
        toolEffectKind: null,
      })
      if (handle) this.toolSpans.set(item.toolCallId, handle)
      return
    }
    if (item.type !== 'tool-done') return
    const handle = this.toolSpans.get(item.toolCallId)
    this.toolSpans.delete(item.toolCallId)
    handle?.end({
      status: item.error ? 'error' : 'ok',
      errorCode: item.error ? 'ENGINE_TOOL_FAILED' : null,
    })
  }

  public end(status: ExecutionSpanStatus): void {
    if (this.ended) return
    this.ended = true
    for (const handle of this.toolSpans.values()) {
      handle.end({
        status: status === 'ok' ? 'error' : status,
        errorCode: status === 'ok' ? 'ENGINE_TOOL_RESULT_MISSING' : 'ENGINE_RUN_INTERRUPTED',
      })
    }
    this.toolSpans.clear()
    this.turnScope?.end({ status })
    this.runScope?.end({ status })
  }
}

/**
 * 改动归属账本的上报面（结构化类型，由装配根注入项目 Mod 的归属账本）：引擎自己在项目里改文件、跑命令，
 * 这里只有它工具调用的起止可报。
 */
interface EngineProjectActivitySource {
  activityFor(request: { projectRoot: string; sessionId: string }): { beginCommand(): () => void }
}

/**
 * 引擎每次工具调用（改文件、跑命令……）从开始到结束记成这一轮 Agent 命令的时间窗：改动时刻落在里面的
 * 文件算引擎的改动。读文件这类工具不改文件，时间窗开着也不会多认什么。
 */
class EngineToolActivityWindows {
  private readonly open = new Map<string, () => void>()

  constructor(private readonly activity: Nullable<{ beginCommand(): () => void }>) {}

  public observe(item: EngineStreamItem): void {
    if (!this.activity || !('type' in item)) return
    if (item.type === 'tool-start') {
      this.open.get(item.toolCallId)?.()
      this.open.set(item.toolCallId, this.activity.beginCommand())
      return
    }
    if (item.type !== 'tool-done') return
    this.open.get(item.toolCallId)?.()
    this.open.delete(item.toolCallId)
  }

  public end(): void {
    for (const end of this.open.values()) end()
    this.open.clear()
  }
}

interface ActiveEngineRun {
  bridge: EngineStreamBridge
  engineId: EngineExecutionBinding['engineId']
  abortController: AbortController
  promise: Promise<void>
}

interface EngineBoundSessionRegistry {
  listEngineMemberSessionIds(engineId?: string): Promise<string[]>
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

/**
 * 确认卡文案的兜底语言。
 *
 * 只在「这条会话从没跑过一轮就来问挂起审批」时用到（headless 探针、重启后的孤儿轮）。与
 * `ProjectGitService` 的同类缺省一致，不另立第二个缺省。
 */
const DefaultEngineLocale: AppLocale = 'zh-CN'

/**
 * 运行终态文案族：**多语，且必须整族一起给**（第五轮 ④）。
 *
 * 判据是真机截图：这几句不是内部诊断，它们经 `ChatRuntimeEvents.aborted/error` →
 * `setLastAssistantMessageRunMarker` 挂在最后一条 assistant 消息上**直接渲染**，中英文界面都会
 * 出现。上一版写死中文，于是 en-US 界面里出现「运行已中止。」——与就绪卡、确认卡当初的病一样，
 * 只是这一族当时被登记成欠账没做。
 *
 * 语言取会话最近一次发送时的界面语言（与确认卡共用 {@link EngineExecutionCoordinator.localesBySession}）；
 * 重启后的孤儿轮没有那一格，按 {@link DefaultEngineLocale} 渲染——语言是展示事实不是执行事实，
 * 刻意不进 WAL。
 */
const EngineRunTerminalText = {
  aborted: {
    'zh-CN': '运行已中止。',
    'en-US': 'The run was stopped.',
  },
  reattachFailed: {
    'zh-CN': '外部引擎恢复失败。',
    'en-US': 'Recovering the external engine failed.',
  },
  reattachInterrupted: {
    'zh-CN': '上一轮已中断，请重新发送。',
    'en-US': 'The previous turn was interrupted — send it again.',
  },
} as const satisfies Record<string, EngineLocalizedText>

export class EngineExecutionCoordinator {
  private readonly activeRuns = new Map<string, ActiveEngineRun>()
  private readonly reattachingSessions = new Map<string, Promise<void>>()
  private revision = 0
  /**
   * 每条会话最近一次发送时的界面语言。
   *
   * 判据：确认卡的标题/正文是**引擎声明的多语文案**（`EnginePendingApproval.title`），落成一句话
   * 需要一个 locale，而 `pendingInteraction` / `resolveConfirmation` 这些查询入口手上没有请求语言。
   * 语言是**展示事实**不是执行事实，所以刻意不进 WAL：重启后按缺省语言渲染一条本来就已经
   * fail-closed 的孤儿卡，比给 WAL 加一格永远要迁移的字段便宜。
   */
  private readonly localesBySession = new Map<string, AppLocale>()

  constructor(
    private readonly service: EngineSessionService = getEngineSessionService(),
    private readonly isEnabled: () => boolean = () => false,
    private readonly createStreamBridge?: EngineStreamBridgeFactory,
    private readonly spanScopeFactory?: ExecutionSpanScopeFactory,
    /** 引擎工具调用的时间窗报给改动归属账本：「本轮改动」与回溯据此认出引擎改的文件。 */
    private readonly projectActivity?: EngineProjectActivitySource
  ) {}

  public async run(
    window: BrowserWindow,
    input: {
      sessionId: string
      binding: EngineExecutionBinding
      /** 准备任务也属于本轮；回调在注册可取消的运行后调用。 */
      prompt: string | ((signal: AbortSignal) => Promise<string>)
      /** 输入区控件产生的本轮覆盖项；协调器只搬运，翻译在方言。 */
      overrides: EngineTurnOverrides
      /** 本次发送的界面语言；确认卡按它把引擎声明的多语文案落成一句话。 */
      locale: AppLocale
      /** 触发本轮的真实用户消息 id；用于把任务和执行账本稳定关联。 */
      rootInputId?: Nullable<string>
      /** 同步内部回执：在准入与 active run 注册完成后通知提交方。 */
      onSubmitted?: () => void
    }
  ): Promise<void> {
    if (!this.isEnabled()) throw new AppError('UNAVAILABLE', '开发引擎当前未启用。')
    if (this.activeRuns.has(input.sessionId))
      throw new AppError('CONFLICT', '该引擎会话已有一轮在执行。')

    this.localesBySession.set(input.sessionId, input.locale)

    const abortController = new AbortController()
    const bridge = this.requireStreamBridge(window, input.sessionId, abortController)
    const active: ActiveEngineRun = {
      bridge,
      engineId: input.binding.engineId,
      abortController,
      promise: Promise.resolve(),
    }
    this.activeRuns.set(input.sessionId, active)
    active.promise = Promise.resolve().then(() => this.consumeRun(bridge, input, abortController))
    try {
      input.onSubmitted?.()
    } catch (error) {
      abortController.abort()
      await active.promise
      throw error
    }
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
    const revision = this.revision
    const prepared = Promise.withResolvers<void>()
    this.reattachingSessions.set(sessionId, prepared.promise)
    try {
      // 必须先清旧 resolver 的 WAL 卡，再允许 pending 查询返回；只有 Codex 原生重发能重新落卡。
      const orphaned = await this.service.prepareReattach(sessionId)
      if (
        !orphaned || revision !== this.revision || !this.isEnabled() || this.activeRuns.has(sessionId)
      ) return

      const abortController = new AbortController()
      const bridge = this.requireStreamBridge(window, sessionId, abortController)
      const active: ActiveEngineRun = {
        bridge,
        engineId: binding.engineId,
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
      prepared.resolve()
    }
  }

  public async resolveConfirmation(payload: ExecutionResolveConfirmationRequest): Promise<void> {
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
    if (payload.confirmationId !== `${approval.turnSeq}:${approval.approvalId}`) {
      throw userFacingError('VALIDATION', '确认卡片已过期，请刷新当前确认请求后重试。', {
        key: 'errors.taskLifecycle.confirmationExpired',
      })
    }
    await this.service.approve(payload.sessionId, approval.turnSeq, approval.approvalId, {
      approved: payload.approved,
      message: toNullable(payload.rejectionMessage),
    })
    const active = this.activeRuns.get(payload.sessionId)
    active?.bridge.handleExecutionState(ChatRuntimeEvents.phase('executing'))
  }

  public async provideInput(payload: ExecutionProvideInputRequest): Promise<void> {
    await this.service.provideInput(payload.sessionId, payload.answer)
    this.activeRuns
      .get(payload.sessionId)
      ?.bridge.handleExecutionState(ChatRuntimeEvents.phase('executing'))
  }

  public async pendingInteraction(
    sessionId: string,
    kind: 'confirmation' | 'input'
  ): Promise<ExecutionHasPendingInteractionResult> {
    if (kind === 'input') {
      const pending = this.service.listPendingInputs(sessionId)
      if (pending.length === 0) return { available: false }
      return {
        available: true,
        interaction: {
          kind: 'input',
          executionId: sessionId,
          question: pending[0]!.question,
        },
      }
    }
    const pending = await this.service.listPendingApprovals(sessionId)
    if (pending.length === 0) return { available: false }
    const approval = pending[0]
    return {
      available: true,
      interaction: {
        kind: 'confirmation',
        executionId: sessionId,
        confirmationId: `${approval.turnSeq}:${approval.approvalId}`,
        message: this.approvalMessage(sessionId, approval.title, approval.detail),
      },
    }
  }

  /** 给既有 hook/runtime-status 门面投影同形状状态，查询 engine 会话时不误入 Solo 控制器。 */
  public async runtimeStatus(sessionId: string): Promise<SessionExecutionStatus> {
    const active = this.activeRuns.get(sessionId)
    const hasPendingConfirmation = (await this.service.listPendingApprovals(sessionId)).length > 0
    const hasPendingInput = this.service.listPendingInputs(sessionId).length > 0
    const running = !!active || this.service.isRunning(sessionId)
    const cancelRequested = !!active?.abortController.signal.aborted
    return {
      hasPendingConfirmation,
      hasPendingInput,
      running,
      pendingPrompt: hasPendingConfirmation || hasPendingInput,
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
    if (active) await active.promise
    return !!active
  }

  /** 关门净退场：先中止并等待每条流发完 aborted 终态，再释放 driver。 */
  public async disable(boundSessionIds: readonly string[] = []): Promise<void> {
    this.revision++
    const preparations = [...this.reattachingSessions.values()]
    const runs = [...this.activeRuns.entries()]
    const sessionIds = new Set([
      ...boundSessionIds,
      ...this.reattachingSessions.keys(),
      ...runs.map(([sessionId]) => sessionId),
      ...this.service.listSessionIds(),
    ])
    for (const [, run] of runs) {
      run.abortController.abort()
    }
    // 一条方言的 cancel 失败不能阻断其他会话收尾；abort signal 仍会推动各自生成器退出。
    await Promise.allSettled([...sessionIds].map((sessionId) => this.service.cancel(sessionId)))
    await Promise.allSettled([...preparations, ...runs.map(([, run]) => run.promise)])
    await Promise.allSettled([...sessionIds].map((sessionId) => this.service.release(sessionId)))
    // 展示语言随会话一起收场：门再打开时会由下一次发送重新写入。
    for (const sessionId of sessionIds) this.localesBySession.delete(sessionId)
  }

  /** 单个资源插件停用时只收敛归属它的引擎，不影响其他已运行引擎。 */
  public async disableEngine(
    engineId: EngineExecutionBinding['engineId'],
    boundSessionIds: readonly string[] = []
  ): Promise<void> {
    const runs = [...this.activeRuns.entries()].filter(([, run]) => run.engineId === engineId)
    const sessionIds = new Set([
      ...boundSessionIds,
      ...runs.map(([sessionId]) => sessionId),
      ...this.service.listSessionIdsByEngine(engineId),
    ])
    for (const [, run] of runs) run.abortController.abort()
    await Promise.allSettled([...sessionIds].map((sessionId) => this.service.cancel(sessionId)))
    await Promise.allSettled(runs.map(([, run]) => run.promise))
    await Promise.allSettled([...sessionIds].map((sessionId) => this.service.release(sessionId)))
    for (const sessionId of sessionIds) this.localesBySession.delete(sessionId)
  }

  private async consumeRun(
    bridge: EngineStreamBridge,
    input: {
      sessionId: string
      binding: EngineExecutionBinding
      prompt: string | ((signal: AbortSignal) => Promise<string>)
      overrides: EngineTurnOverrides
      rootInputId?: Nullable<string>
    },
    abortController: AbortController
  ): Promise<void> {
    const observation = new EngineRunSpanObservation(this.spanScopeFactory, {
      sessionId: input.sessionId,
      rootInputId: input.rootInputId ?? null,
      engineId: input.binding.engineId,
      model: input.overrides.model ?? null,
      reattach: false,
    })
    const toolActivity = this.createToolActivityWindows(input.sessionId, input.binding)
    let spanStatus: ExecutionSpanStatus = 'ok'
    bridge.handleExecutionState(ChatRuntimeEvents.turnStart(1))
    try {
      abortController.signal.throwIfAborted()
      const prompt = await preparePrompt(input.prompt, abortController.signal)
      abortController.signal.throwIfAborted()
      for await (const item of this.service.run({
        velarSessionId: input.sessionId,
        engineId: input.binding.engineId,
        prompt,
        workspaceRoot: input.binding.workspaceRoot,
        // 审批档：输入区选的那一格**落到唯一的安全轴**（方言只读 `sandboxProfile`）。
        // 不在 overrides 里再留一份让方言自己去读——安全轴两个权威源的后果就是
        // 「界面显示按需询问、实际跑的是不问」。缺席即 `default`（弹原生确认卡）。
        sandboxProfile: input.overrides.approvalProfile ?? 'default',
        overrides: input.overrides,
        signal: abortController.signal,
      })) {
        observation.observe(item)
        toolActivity.observe(item)
        this.bridgeItem(bridge, input.sessionId, item)
      }
      // 方言可以在取消后正常结束生成器；流终态与观测账本必须采用同一个结果。
      spanStatus = abortController.signal.aborted ? 'aborted' : 'ok'
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      bridge.handleExecutionState(
        spanStatus === 'aborted'
          ? ChatRuntimeEvents.aborted(
              this.terminalMessage(input.sessionId, EngineRunTerminalText.aborted),
              undefined,
              'EXECUTION_ABORTED'
            )
          : ChatRuntimeEvents.done()
      )
    } catch (error) {
      const appError = AppError.from(error)
      const aborted =
        !isEngineRunUnconfirmedError(error) &&
        (abortController.signal.aborted || appError.code === 'EXECUTION_ABORTED')
      spanStatus = aborted ? 'aborted' : 'error'
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      bridge.handleExecutionState(
        aborted
          ? ChatRuntimeEvents.aborted(
              this.errorMessage(input.sessionId, appError) ||
                this.terminalMessage(input.sessionId, EngineRunTerminalText.aborted),
              undefined,
              'EXECUTION_ABORTED'
            )
          : ChatRuntimeEvents.error(
              this.errorMessage(input.sessionId, appError),
              appError.code,
              appError.context
            )
      )
    } finally {
      observation.end(spanStatus)
      toolActivity.end()
      this.activeRuns.delete(input.sessionId)
    }
  }

  private async consumeReattach(
    bridge: EngineStreamBridge,
    sessionId: string,
    binding: EngineExecutionBinding,
    abortController: AbortController
  ): Promise<void> {
    const observation = new EngineRunSpanObservation(this.spanScopeFactory, {
      sessionId,
      rootInputId: null,
      engineId: binding.engineId,
      model: null,
      reattach: true,
    })
    const toolActivity = this.createToolActivityWindows(sessionId, binding)
    let spanStatus: ExecutionSpanStatus = 'aborted'
    bridge.handleExecutionState(ChatRuntimeEvents.turnStart(1))
    try {
      for await (const item of this.service.reattach({
        velarSessionId: sessionId,
        workspaceRoot: binding.workspaceRoot,
        signal: abortController.signal,
      })) {
        observation.observe(item)
        toolActivity.observe(item)
        this.bridgeItem(bridge, sessionId, item)
      }
      const latest = await this.service.getLatestTurn(sessionId)
      spanStatus =
        latest?.state === 'completed' ? 'ok' : latest?.state === 'failed' ? 'error' : 'aborted'
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      if (latest?.state === 'completed') bridge.handleExecutionState(ChatRuntimeEvents.done())
      else if (latest?.state === 'failed')
        bridge.handleExecutionState(
          ChatRuntimeEvents.error(
            this.terminalMessage(sessionId, EngineRunTerminalText.reattachFailed),
            'EXECUTION_FAILED'
          )
        )
      else
        bridge.handleExecutionState(
          ChatRuntimeEvents.aborted(
            this.terminalMessage(sessionId, EngineRunTerminalText.reattachInterrupted),
            undefined,
            'EXECUTION_ABORTED'
          )
        )
    } catch (error) {
      const appError = AppError.from(error)
      const aborted =
        !isEngineRunUnconfirmedError(error) &&
        (abortController.signal.aborted || appError.code === 'EXECUTION_ABORTED')
      spanStatus = aborted ? 'aborted' : 'error'
      bridge.handleExecutionState(ChatRuntimeEvents.turnEnd(1))
      bridge.handleExecutionState(
        aborted
          ? ChatRuntimeEvents.aborted(
              this.terminalMessage(sessionId, EngineRunTerminalText.aborted),
              undefined,
              'EXECUTION_ABORTED'
            )
          : ChatRuntimeEvents.error(
              this.errorMessage(sessionId, appError),
              appError.code,
              appError.context
            )
      )
    } finally {
      observation.end(spanStatus)
      toolActivity.end()
      this.activeRuns.delete(sessionId)
    }
  }

  private createToolActivityWindows(
    sessionId: string,
    binding: EngineExecutionBinding
  ): EngineToolActivityWindows {
    return new EngineToolActivityWindows(
      this.projectActivity && binding.workspaceRoot
        ? this.projectActivity.activityFor({ projectRoot: binding.workspaceRoot, sessionId })
        : null
    )
  }

  private bridgeItem(bridge: EngineStreamBridge, sessionId: string, item: EngineStreamItem): void {
    if (!('type' in item)) {
      bridge.handleExecutionState(
        item.kind === 'input-request'
          ? ChatRuntimeEvents.awaitingInput(sessionId, item.input.question)
          : ChatRuntimeEvents.awaitingConfirmation(
              sessionId,
              this.approvalMessage(sessionId, item.approval.title, item.approval.detail),
              undefined,
              undefined,
              `${item.approval.turnSeq}:${item.approval.approvalId}`
            )
      )
      return
    }
    const { seq: _seq, ...event } = item
    bridge.handleEvent(event)
  }

  /**
   * 引擎声明的多语标题/正文 → 确认卡上的一句话。
   *
   * 文案的所有者是引擎（类型是 `EngineLocalizedText`，方言塞不进单语字符串）；协调器只负责
   * 按这条会话的界面语言取一格。
   */
  private approvalMessage(
    sessionId: string,
    title: EngineLocalizedText,
    detail: Nullable<EngineLocalizedText>
  ): string {
    const locale = this.sessionLocale(sessionId)
    const head = resolveEngineLocalizedText(locale, title)
    return detail ? `${head}\n\n${resolveEngineLocalizedText(locale, detail)}` : head
  }

  /** 运行终态文案（Velar 自己写的那一族）→ 这条会话界面语言的一句话。 */
  private terminalMessage(sessionId: string, text: EngineLocalizedText): string {
    return resolveEngineLocalizedText(this.sessionLocale(sessionId), text)
  }

  /**
   * 失败原因 → 这条会话界面语言的一句话。
   *
   * `EngineLocalizedAppError` 按多语取一格；其余（SDK / CLI / 第三方库抛的）按原文透传——
   * 那是引擎的话，Velar 既不代它翻译，也不拿自己的一句话把它盖掉（盖掉就丢了唯一的诊断线索）。
   */
  private errorMessage(sessionId: string, error: unknown): string {
    return resolveEngineErrorMessage(this.sessionLocale(sessionId), error)
  }

  private sessionLocale(sessionId: string): AppLocale {
    return this.localesBySession.get(sessionId) ?? DefaultEngineLocale
  }

  private requireStreamBridge(
    window: BrowserWindow,
    sourceSessionId: string,
    abortController: AbortController
  ): EngineStreamBridge {
    if (!this.createStreamBridge)
      throw new AppError(
        'INVARIANT',
        'EngineExecutionCoordinator 缺少 chat stream bridge factory。'
      )
    return this.createStreamBridge(window, sourceSessionId, (error) => {
      abortController.abort(error)
      // 迟到的旧流写盘失败只能终止旧轮，不能按 sessionId 取消后续新轮。
      if (this.activeRuns.get(sourceSessionId)?.abortController !== abortController) return
      void this.service.cancel(sourceSessionId).catch((cancelError) => {
        Log.tag('EngineExecutionCoordinator').error('聊天流写盘失败后的引擎取消失败', {
          error: cancelError,
          sourceSessionId,
        })
      })
    })
  }
}
