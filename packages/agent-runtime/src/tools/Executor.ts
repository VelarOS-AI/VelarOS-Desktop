import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import {
  type AgentEvent,
  type ChatContextEvidenceRecord,
  type ChatRuntimeEvent,
  type StreamToolCallPayload,
  type StreamToolMetadataPayload,
  type StreamToolProgressPayload,
  type StreamToolResultEffects,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { ContextCodeEditRecallGuard } from '../agent/context/ContextCodeEditRecallGuard'
import type { ContextPayloadStore } from '../agent/context/ContextPayloadStore'
import { contextEvidenceLedger } from '../agent/ContextEvidenceLedger'
import {
  completeProviderTurnSnapshot,
  ContextPayloadKernelToolOutputStore,
  isKernelWriteLikeTool,
  KernelToolLoopGuard,
  type KernelToolOutputStore,
  KernelToolResultMaterializer,
  type ProviderTurnEventReducer,
  type ProviderTurnSnapshot,
} from '../kernel'
import { cloneOrchestratorSnapshot, type OrchestratorRuntimeSnapshot } from '../orchestration'

import { BrowserToolResultEnhancer, type ToolResultModelImage } from './BrowserToolResultEnhancer'
import {
  isControlToolName,
  ReflectToolCallToolName,
  SerialToolChainToolName,
  TimedToolCallToolName,
} from './ControlToolInput'
import { ControlToolRunner } from './ControlToolRunner'
import type {
  ToolExecutionPolicy,
  ToolExecutionPolicyContext,
  ToolExecutionPrepared,
  ToolFailureResult,
} from './ExecutionPolicy'
import {
  buildToolFailureResult as buildStructuredToolFailureResult,
  type ToolFailureBuildOptions,
} from './ExecutionPolicyFailures'
import { liftGenericModelImage } from './modelImageLift'

const log = logRuntime.tag('ToolExecutor')
const ToolAbortSettlementGraceMs = 250
const ToolCancelledByUserReason = 'Cancelled by user'
const MaxConcurrentConcurrencySafeTools = 8

interface ToolExecutorEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitNotice(event: Extract<AgentEvent, { type: 'notice' }>): void
  emitToolStart(payload: StreamToolCallPayload): void
  emitToolProgress?(payload: StreamToolProgressPayload): void
  emitToolMetadata?(payload: StreamToolMetadataPayload): void
  emitToolDone(payload: {
    toolCallId: string
    result: unknown
    error?: string
    effects?: StreamToolResultEffects
    evidence?: ChatContextEvidenceRecord[]
  }): void
}

interface ActiveToolExecutionContext {
  toolName: string
  args: Record<string, unknown>
  isConcurrencySafe: boolean
  toolContext: ToolExecutionPolicyContext
}

interface ToolExecutorPayloadContext {
  contextPayloadStore?: LooseOptional<ContextPayloadStore>
}

export interface ToolExecutorContextAttentionGuardInput {
  providerMessages: readonly ModelMessage[]
}

export interface PendingTool {
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  /** 是否可与其他工具并发执行 */
  isConcurrencySafe: boolean
  /** 模型发出工具调用时冻结的 orchestrator 快照。 */
  orchestratorSnapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
  status: 'queued' | 'executing' | 'done'
  promise?: Promise<ToolResult>
  result?: ToolResult
}

export interface ToolResult {
  toolCallId: string
  toolName: string
  args?: Record<string, unknown>
  result: unknown
  modelResult?: unknown
  error?: string
  evidence?: ChatContextEvidenceRecord[]
  modelImage?: ToolResultModelImage
}

type ToolExecutionSettlement =
  | { status: 'completed'; result: ToolResult }
  | { status: 'failed'; error: unknown }
  | { status: 'aborted' }

/**
 * 工具执行编排器。
 *
 * 核心思路：
 * 1. 工具调用片段进入流时立即开始执行，不等待模型流结束
 * 2. 标记为并发安全的工具之间可以并行
 * 3. 有副作用的工具必须串行执行
 * 4. 结果按工具接收顺序输出，保证消息历史一致性
 * 5. 某个工具出错时，取消其他正在执行的同轮工具
 */
export class ToolExecutor {
  private readonly tools: PendingTool[] = []
  private readonly ctx: ToolExecutionPolicyContext
  private readonly events: ToolExecutorEvents
  private siblingAbort: AbortController
  private siblingErrored = false
  private siblingErrorName = ''
  private terminalError: LooseOptional<AppError> = null
  private readonly executionPolicy: ToolExecutionPolicy
  private readonly browserToolResultEnhancer: BrowserToolResultEnhancer
  private readonly controlToolRunner: ControlToolRunner
  private readonly materializer: KernelToolResultMaterializer
  private readonly loopGuard = new KernelToolLoopGuard()
  private readonly codeEditRecallGuard = new ContextCodeEditRecallGuard()
  private contextAttentionGuardMessages: readonly ModelMessage[] = []
  private readonly recalledContextRefs = new Set<string>()
  private failureBatchResultCursor = 0
  private providerTurnReducer: LooseOptional<ProviderTurnEventReducer>
  private onProviderTurnSnapshot: LooseOptional<(snapshot: ProviderTurnSnapshot) => void>
  private providerTurnSnapshotEmitted = false

  constructor(
    ctx: ToolExecutionPolicyContext,
    events: ToolExecutorEvents,
    executionPolicy: ToolExecutionPolicy,
    options: {
      contextAttentionGuard?: LooseOptional<ToolExecutorContextAttentionGuardInput>
      providerTurnReducer?: LooseOptional<ProviderTurnEventReducer>
      onProviderTurnSnapshot?: LooseOptional<(snapshot: ProviderTurnSnapshot) => void>
      outputStore?: LooseOptional<KernelToolOutputStore>
    } = {}
  ) {
    this.ctx = ctx
    this.events = events
    this.executionPolicy = executionPolicy
    this.browserToolResultEnhancer = new BrowserToolResultEnhancer({
      ctx: this.ctx,
      events: this.events,
    })
    this.controlToolRunner = new ControlToolRunner({
      ctx: this.ctx,
      events: this.events,
      executionPolicy: this.executionPolicy,
      executePreparedTool: this.executePreparedTool.bind(this),
      finalizeResult: this.finalizeResult.bind(this),
      buildExecutionAppError: this.buildExecutionAppError.bind(this),
      applyExecutionFailureSideEffects: this.applyExecutionFailureSideEffects.bind(this),
      readTerminalError: () => this.terminalError,
    })
    this.providerTurnReducer = toNullable(options.providerTurnReducer)
    this.onProviderTurnSnapshot = toNullable(options.onProviderTurnSnapshot)
    this.materializer = new KernelToolResultMaterializer({
      outputStore: toNullable(options.outputStore) ?? this.createContextPayloadOutputStore(),
    })
    // 当某个工具出错时只取消兄弟工具，不影响整个 agent
    this.siblingAbort = new AbortController()
    if (options.contextAttentionGuard) {
      this.configureContextAttentionGuard(options.contextAttentionGuard)
    }
  }

  public configureContextAttentionGuard(input: ToolExecutorContextAttentionGuardInput): void {
    this.contextAttentionGuardMessages = input.providerMessages
  }

  public configureProviderTurnReducer(
    input: ProviderTurnEventReducer,
    onSnapshot?: LooseOptional<(snapshot: ProviderTurnSnapshot) => void>
  ): void {
    this.providerTurnReducer = input
    this.providerTurnSnapshotEmitted = false
    if (onSnapshot) {
      this.onProviderTurnSnapshot = onSnapshot
    }
  }

  /**
   * 注册一个工具并立即尝试执行
   */
  public enqueue(
    toolCallId: string,
    toolName: string,
    args: Record<string, unknown> | undefined,
    isConcurrencySafe: boolean
  ): void {
    // TODO[主链路-47]: tool-call 从模型流进入这里；并发安全工具可并行，有副作用工具会排队串行。
    const canonicalToolName = this.executionPolicy.resolveCanonicalToolName(toolName)
    const providerArgs = this.readProviderToolArgs(canonicalToolName, args)
    const pendingArgs = providerArgs.ok ? providerArgs.args : {}
    const canonicalConcurrencySafe =
      !providerArgs.ok
        ? false
        : canonicalToolName === toolName
        ? isConcurrencySafe
        : this.executionPolicy.resolveConcurrencySafe(canonicalToolName, pendingArgs)
    const pending: PendingTool = {
      toolCallId,
      toolName: canonicalToolName,
      args: pendingArgs,
      isConcurrencySafe: canonicalConcurrencySafe,
      orchestratorSnapshot: this.captureOrchestratorSnapshot(),
      status: 'queued',
    }
    this.tools.push(pending)
    if (!providerArgs.ok) {
      pending.status = 'executing'
      pending.promise = this.finalizeResult(pending, {
        toolCallId,
        toolName: canonicalToolName,
        args: pendingArgs,
        error: providerArgs.reason,
        result: providerArgs.result,
      }).finally(() => {
        pending.status = 'done'
        this.drainQueue()
      })
      return
    }
    const guardDecision = this.codeEditRecallGuard.evaluate({
      messages: this.contextAttentionGuardMessages,
      toolName: canonicalToolName,
      recalledRefs: [...this.recalledContextRefs],
    })
    if (!guardDecision.allowed) {
      pending.status = 'executing'
      pending.promise = this.finalizeResult(pending, {
        toolCallId,
        toolName: canonicalToolName,
        args: pendingArgs,
        error: guardDecision.reason,
        result: this.buildToolFailureResult(
          'context_recall_required_before_edit',
          guardDecision.reason,
          canonicalToolName
        ),
      }).finally(() => {
        pending.status = 'done'
        this.drainQueue()
      })
      return
    }
    if (!isControlToolName(canonicalToolName)) {
      const unavailableDecision = this.executionPolicy.prepareUnavailableExecution({
        toolCallId,
        toolName: canonicalToolName,
        args: pendingArgs,
        baseContext: this.ctx,
        abortSignal: this.ctx.abortSignal,
        emitProgress: (chunk) => this.emitToolProgress(toolCallId, chunk),
        updateMetadata: (payload) => this.emitToolMetadata(toolCallId, payload),
        orchestratorSnapshot: pending.orchestratorSnapshot,
      })
      if (unavailableDecision) {
        const executionToolName = unavailableDecision.toolName ?? canonicalToolName
        pending.status = 'executing'
        pending.promise = this.finalizeResult(pending, {
          toolCallId,
          toolName: executionToolName,
          args: pendingArgs,
          error: unavailableDecision.error,
          result: this.executionPolicy.buildBlockedFailureResult(
            executionToolName,
            unavailableDecision.error,
            this.ctx
          ),
        }).finally(() => {
          pending.status = 'done'
          this.drainQueue()
        })
        return
      }
    }
    this.drainQueue()
  }

  /**
   * 等待所有未完成的工具执行完毕，按顺序收集结果
   */
  public async collectAll(): Promise<ToolResult[]> {
    // TODO[主链路-48]: 本轮 stream 结束后等待所有工具收敛，结果按接收顺序返回给 history。
    while (this.hasPending) {
      this.drainQueue()
      const promises = this.tools
        .filter((tool) => tool.status === 'executing' && tool.promise)
        .map((tool) => tool.promise!)
      if (promises.isEmpty) {
        // 不变量：只要 hasPending=true，drainQueue 之后必定有处于 executing 的工具
        // （否则就一直没人会 done）。走到这里意味着调度器/canRun 出现 bug，例如
        // 队列里全是 unsafe 但被自己阻塞、或某轮 race 条件导致 promise 字段被清空。
        // 静默 break 会带着只完成一半的 tool-result 写回 history，破坏 tool-call/result 配对，
        // 因此宁可显式抛出让上层把这一轮判为失败，也不要让历史悄悄半截。
        const queuedTools = this.tools
          .filter((t) => t.status === 'queued')
          .map((t) => ({ name: t.toolName, safe: t.isConcurrencySafe }))
        log.error('工具收集不变量被破坏：存在待处理工具但没有执行中的工具', {
          queued: queuedTools,
          totalTools: this.tools.length,
          completedTools: this.tools.filter((t) => t.status === 'done').length,
        })
        throw new AppError(
          'TOOL_INVARIANT',
          'ToolExecutor 调度异常：还有等待中的工具但调度器没启动任何 promise；终止本轮以避免历史损坏。',
          undefined,
          { queuedToolCount: queuedTools.length }
        )
      }

      await Promise.allSettled(promises)
    }

    const results = this.tools.filter((t) => isPresent(t.result)).map((t) => t.result!)
    this.applyRepeatedFailureBatchGuard(results)
    this.emitProviderTurnSnapshot()
    return results
  }

  /** 返回本轮工具执行过程中记录的终止错误。 */
  public getTerminalError(): LooseOptional<AppError> {
    return this.terminalError
  }

  /** 是否还有未完成的工具 */
  get hasPending(): boolean {
    return this.tools.some((t) => t.status !== 'done')
  }

  // ─── 内部 ───────────────────────────────────────────────────────────────────

  private drainQueue(): void {
    while (true) {
      const next = this.tools.find((tool) => tool.status === 'queued')
      if (!next) return

      if (!this.canRun(next.isConcurrencySafe)) return

      this.execute(next)
    }
  }

  private canRun(isConcurrencySafe: boolean): boolean {
    const executing = this.tools.filter((t) => t.status === 'executing')
    if (executing.isEmpty) return true
    return (
      isConcurrencySafe &&
      executing.every((t) => t.isConcurrencySafe) &&
      executing.length < MaxConcurrentConcurrencySafeTools
    )
  }

  private execute(tool: PendingTool): void {
    tool.status = 'executing'

    tool.promise = this.runOne(tool).finally(() => {
      tool.status = 'done'
      // 有工具完成后尝试推进队列
      this.drainQueue()
    })
  }

  private async runOne(tool: PendingTool): Promise<ToolResult> {
    if (this.siblingErrored && this.siblingAbort.signal.aborted) {
      const reason = `Cancelled: sibling tool "${this.siblingErrorName}" failed`
      return this.finalizeResult(tool, {
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        error: reason,
        result: this.buildToolFailureResult('tool_cancelled', reason, tool.toolName),
      })
    }

    if (this.ctx.abortSignal.aborted) {
      const reason = ToolCancelledByUserReason
      return this.finalizeResult(tool, {
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        error: reason,
        result: this.buildToolFailureResult('tool_cancelled', reason, tool.toolName),
      })
    }

    const startedAt = Date.now()
    log.info('tool execute start', { name: tool.toolName, id: tool.toolCallId })

    // 每个工具独立的 AbortController（可被 sibling cancel）
    const toolAbort = new AbortController()
    const parentOff = () => toolAbort.abort('parent')
    const siblingOff = () => toolAbort.abort('sibling')
    this.ctx.abortSignal.addEventListener('abort', parentOff, { once: true })
    this.siblingAbort.signal.addEventListener('abort', siblingOff, { once: true })

    let result: ToolResult
    let terminalError: LooseOptional<AppError> = null
    let activeExecutionContext: LooseOptional<ActiveToolExecutionContext> = null
    try {
      if (isControlToolName(tool.toolName)) {
        result = await this.runControlToolCall(tool, toolAbort)
      } else {
        // TODO[主链路-49]: 真正执行工具前先做权限、参数和可执行性检查，失败结果也会作为 tool result 返回模型。
        const decision = this.executionPolicy.prepareExecution({
          toolCallId: tool.toolCallId,
          toolName: tool.toolName,
          args: tool.args,
          baseContext: this.ctx,
          abortSignal: toolAbort.signal,
          emitProgress: (chunk) => this.emitToolProgress(tool.toolCallId, chunk),
          updateMetadata: (payload) => this.emitToolMetadata(tool.toolCallId, payload),
          orchestratorSnapshot: tool.orchestratorSnapshot,
        })
        if (!decision.allowed) {
          const executionToolName = decision.toolName ?? tool.toolName
          log.warn('tool execute end', {
            name: executionToolName,
            id: tool.toolCallId,
            status: 'blocked',
            durationMs: Date.now() - startedAt,
          })
          return await this.finalizeResult(tool, {
            toolCallId: tool.toolCallId,
            toolName: executionToolName,
            error: decision.error,
            result: this.executionPolicy.buildBlockedFailureResult(
              executionToolName,
              decision.error,
              this.ctx
            ),
          })
        }

        const executionToolName = decision.prepared.toolName
        const writeLike = isKernelWriteLikeTool({
          toolName: executionToolName,
          args: tool.args,
          permissions: decision.prepared.tool.permissions,
        })
        const loopGuardMessage = this.loopGuard.checkRepeatedWriteLikeSuccess({
          toolName: executionToolName,
          args: tool.args,
          writeLike,
        })
        if (loopGuardMessage) {
          log.warn('tool execute end', {
            name: executionToolName,
            id: tool.toolCallId,
            status: 'blocked',
            reason: 'tool_loop_guard',
            durationMs: Date.now() - startedAt,
          })
          return await this.finalizeResult(tool, {
            toolCallId: tool.toolCallId,
            toolName: executionToolName,
            error: loopGuardMessage,
            result: this.buildToolFailureResult(
              'tool_loop_guard',
              loopGuardMessage,
              executionToolName
            ),
          })
        }

        // TODO[主链路-50]: 工具函数在这里被调用；输出会通过 emitToolDone 推给 UI，并在外层追加进下一轮模型 history。
        activeExecutionContext = {
          toolName: executionToolName,
          args: tool.args,
          isConcurrencySafe: tool.isConcurrencySafe,
          toolContext: decision.prepared.toolContext,
        }
        result = await this.executePreparedToolWithAbortSettlement(
          tool,
          decision.prepared,
          tool.args,
          executionToolName,
          toolAbort.signal
        )
        if (!result.error) {
          this.loopGuard.recordSuccess({
            toolName: executionToolName,
            args: tool.args,
            writeLike,
          })
        }
      }
      const status = result.error ? 'error' : 'completed'
      const logEnd = result.error ? log.warn.bind(log) : log.info.bind(log)
      logEnd('tool execute end', {
        name: tool.toolName,
        id: tool.toolCallId,
        status,
        error: toOptional(result.error),
        durationMs: Date.now() - startedAt,
      })
    } catch (err) {
      const appError = this.buildExecutionAppError(err, activeExecutionContext?.toolContext)
      // 把工具失败回灌到 coding session：这样 deduper 能识别"模型忽视 hint 反复
      // 撞同样错误"的模式，下次同参数重试时直接拦截升级提示，省掉一次内核往返。
      terminalError = this.applyExecutionFailureSideEffects({
        toolName: activeExecutionContext?.toolName ?? tool.toolName,
        args: activeExecutionContext?.args ?? tool.args,
        isConcurrencySafe: activeExecutionContext?.isConcurrencySafe ?? tool.isConcurrencySafe,
        toolContext: activeExecutionContext?.toolContext,
        error: appError,
      })
      result = {
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        result: this.executionPolicy.buildExecutionFailureResult(
          activeExecutionContext?.toolName ?? tool.toolName,
          appError
        ),
        error: appError.message,
      }

      log.warn('tool execute end', {
        name: tool.toolName,
        id: tool.toolCallId,
        status: 'error',
        code: appError.code,
        durationMs: Date.now() - startedAt,
      })
    } finally {
      this.ctx.abortSignal.removeEventListener('abort', parentOff)
      this.siblingAbort.signal.removeEventListener('abort', siblingOff)
    }

    const finalized = await this.finalizeResult(tool, result)

    if (terminalError) {
      throw terminalError
    }

    return finalized
  }

  private async runControlToolCall(
    wrapperTool: PendingTool,
    toolAbort: AbortController
  ): Promise<ToolResult> {
    return this.controlToolRunner.run(wrapperTool, toolAbort)
  }

  private emitToolProgress(toolCallId: string, chunk: string): void {
    if (!chunk) return

    this.events.emitToolProgress?.({
      toolCallId,
      chunk,
      timestamp: Date.now(),
    })
  }

  private emitToolMetadata(
    toolCallId: string,
    payload: { title?: string; metadata?: Record<string, unknown> }
  ): void {
    const title = payload.title?.trim()
    const metadata = payload.metadata
    if (!title && !metadata) return

    this.events.emitToolMetadata?.({
      toolCallId,
      title: toOptional(title),
      metadata,
      timestamp: Date.now(),
    })
  }

  private buildExecutionAppError(
    error: unknown,
    toolContext?: LooseOptional<ToolExecutionPolicyContext>
  ): AppError {
    const rawAppError = AppError.from(error)
    const orchestratorMessage = toolContext
      ? this.executionPolicy.describeOrchestratorError(error, toolContext)
      : null
    if (!orchestratorMessage) return rawAppError

    return new AppError(
      rawAppError.code,
      `${rawAppError.message}\n${orchestratorMessage}`,
      rawAppError
    )
  }

  private applyExecutionFailureSideEffects(input: {
    toolName: string
    args: Record<string, unknown>
    isConcurrencySafe: boolean
    toolContext?: LooseOptional<ToolExecutionPolicyContext>
    error: AppError
  }): LooseOptional<AppError> {
    if (input.toolContext) {
      this.executionPolicy.recordFailure({
        toolName: input.toolName,
        args: input.args,
        error: input.error,
        toolContext: input.toolContext,
      })
    }

    // 有副作用的工具出错时广播取消兄弟工具
    if (
      this.executionPolicy.shouldAbortSiblings({
        toolName: input.toolName,
        error: input.error,
        isConcurrencySafe: input.isConcurrencySafe,
      })
    ) {
      this.siblingErrored = true
      this.siblingErrorName = input.toolName
      this.siblingAbort.abort('sibling_error')
    }

    const terminalError = this.executionPolicy.isTerminalExecutionError(input.error)
      ? input.error
      : null
    if (terminalError && !this.terminalError) {
      this.terminalError = terminalError
    }
    // 终止级别错误（用户拒绝确认 / EXECUTION_ABORTED 等）必须立刻取消所有兄弟工具：
    // shouldAbortSiblings 可能因为 isConcurrencySafe 等启发式条件返回 false，
    // 但终止类错误一旦出现就不应再让其他工具继续跑下去。
    if (terminalError && !this.siblingAbort.signal.aborted) {
      this.siblingErrored = true
      this.siblingErrorName = input.toolName
      this.siblingAbort.abort('terminal_error')
    }

    return terminalError
  }

  private async executePreparedTool(
    tool: PendingTool,
    prepared: ToolExecutionPrepared,
    args: Record<string, unknown> | undefined,
    toolName: string
  ): Promise<ToolResult> {
    const output = await this.executionPolicy.executePrepared(prepared, args, toolName)
    const enhanced = await this.browserToolResultEnhancer.enhance(tool, output)
    // 通用模型图片提升：非 browser 工具（如 Computer Use 桌面截图）通过返回 modelImage 让模型看到图。
    return liftGenericModelImage(enhanced, output)
  }

  private async executePreparedToolWithAbortSettlement(
    tool: PendingTool,
    prepared: ToolExecutionPrepared,
    args: Record<string, unknown> | undefined,
    toolName: string,
    abortSignal: AbortSignal
  ): Promise<ToolResult> {
    const execution = this.executePreparedTool(tool, prepared, args, toolName).then(
      (result): ToolExecutionSettlement => ({ status: 'completed', result }),
      (error): ToolExecutionSettlement => ({ status: 'failed', error })
    )
    const abortSettlement = this.createAbortSettlement(abortSignal)

    try {
      const settlement = await Promise.race([execution, abortSettlement.promise])
      switch (settlement.status) {
        case 'completed':
          return settlement.result
        case 'failed':
          throw settlement.error
        case 'aborted': {
          const reason = this.resolveAbortSettlementReason()
          log.warn('tool ignored abort; settling as cancelled', {
            name: toolName,
            id: tool.toolCallId,
            graceMs: ToolAbortSettlementGraceMs,
            reason,
          })
          return {
            toolCallId: tool.toolCallId,
            toolName,
            error: reason,
            result: this.buildToolFailureResult('tool_cancelled', reason, toolName, {
              details: {
                graceMs: ToolAbortSettlementGraceMs,
              },
            }),
          }
        }
      }
    } finally {
      abortSettlement.cleanup()
    }
  }

  private createAbortSettlement(abortSignal: AbortSignal): {
    promise: Promise<ToolExecutionSettlement>
    cleanup: () => void
  } {
    const timers = new TimerScope({ name: 'ToolExecutor.abortSettlement' })
    let onAbort: Nullable<() => void> = null
    let cleaned = false
    const promise = new Promise<ToolExecutionSettlement>((resolve) => {
      const scheduleSettlement = (): void => {
        if (cleaned) return

        timers.after(ToolAbortSettlementGraceMs, () => resolve({ status: 'aborted' }), {
          label: 'ToolExecutor.abortSettlement.grace',
          unref: true,
        })
      }

      if (abortSignal.aborted) {
        scheduleSettlement()
        return
      }

      onAbort = scheduleSettlement
      abortSignal.addEventListener('abort', onAbort, { once: true })
    })

    return {
      promise,
      cleanup: () => {
        cleaned = true
        if (onAbort) {
          abortSignal.removeEventListener('abort', onAbort)
        }
        timers.dispose()
      },
    }
  }

  private resolveAbortSettlementReason(): string {
    if (this.siblingErrored && this.siblingAbort.signal.aborted) return `Cancelled: sibling tool "${this.siblingErrorName}" failed`

    return ToolCancelledByUserReason
  }

  private async finalizeResult(tool: PendingTool, result: ToolResult): Promise<ToolResult> {
    // 提取 notice（user-action-card / workspace-auto-approval / workspace-switch / system-tool-install 等嵌在结果里）、
    const materialized = await this.materializer.materialize({
      sessionId: this.readSessionId(),
      localInstructionClaimScope: this.providerTurnReducer?.snapshot().turnId,
      toolCallId: result.toolCallId,
      toolName: result.toolName,
      args: tool.args,
      result: result.result,
      error: result.error,
      // 发现/索引类工具（如 tool_map）声明 outputInline：输出禁止 page-out，
      // 否则模型拿到的是 __kernelRef 桩、还得 recall_context 召回，自我抵消。
      keepOutputInline: this.executionPolicy.isToolOutputInline(result.toolName),
    })

    // 推送结果对象里提取出来的 notice 事件
    for (const notice of materialized.notices) {
      this.events.emitNotice(notice)
    }

    // capability-auto-approval notice 由 CodingSessionTracker 持有，不嵌在工具结果里；
    // 在此消费并独立推送，整会话只触发一次
    if (!result.error) {
      const capNotice = this.executionPolicy.consumePendingAutoApprovalNotice(
        result.toolName,
        this.ctx
      )
      if (capNotice) {
        this.events.emitNotice({
          type: 'notice',
          kind: 'capability-auto-approval',
          payload: capNotice,
        })
      }
    }

    const finalResult: ToolResult = {
      ...result,
      args: tool.args,
      result: materialized.displayResult,
      modelResult: materialized.modelResult,
    }
    const evidence = contextEvidenceLedger.extractToolEvidence({
      toolCallId: finalResult.toolCallId,
      toolName: finalResult.toolName,
      args: tool.args,
      result: finalResult.result,
      error: finalResult.error,
      effects: materialized.effects,
    })
    if (evidence.length) {
      finalResult.evidence = evidence
      this.ctx.runtimeEvidence?.record(evidence)
    }
    if (finalResult.toolName === 'recall_context' && !finalResult.error) {
      const ref = tool.args.ref
      if (isString(ref)) this.recalledContextRefs.add(ref)
    }
    tool.result = finalResult
    this.settleProviderTurnTool(finalResult)

    this.events.emitToolDone({
      toolCallId: finalResult.toolCallId,
      result: finalResult.result,
      error: finalResult.error,
      effects: materialized.effects,
      evidence: finalResult.evidence,
    })
    return finalResult
  }

  private createContextPayloadOutputStore(): Nullable<KernelToolOutputStore> {
    const payloadStore = (this.ctx as ToolExecutorPayloadContext).contextPayloadStore
    if (!payloadStore) return null

    return new ContextPayloadKernelToolOutputStore(payloadStore)
  }

  private settleProviderTurnTool(result: ToolResult): void {
    if (!this.providerTurnReducer) return

    try {
      if (isPresent(result.error)) {
        this.providerTurnReducer.apply({
          type: 'tool-failed',
          toolCallId: result.toolCallId,
          error: result.error,
        })
        return
      }

      this.providerTurnReducer.apply({
        type: 'tool-succeeded',
        toolCallId: result.toolCallId,
        output: result.modelResult ?? result.result,
      })
    } catch (error) {
      log.warn('provider turn tool settlement failed', {
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        error: AppError.getMessage(error),
      })
      this.providerTurnReducer.apply({
        type: 'diagnostic',
        code: 'tool-settlement-unmatched',
        message: AppError.getMessage(error),
        details: {
          toolCallId: result.toolCallId,
          toolName: result.toolName,
        },
      })
    }
  }

  private emitProviderTurnSnapshot(): void {
    if (!this.providerTurnReducer || !this.onProviderTurnSnapshot) return
    if (this.providerTurnSnapshotEmitted) return

    try {
      const completion = completeProviderTurnSnapshot(this.providerTurnReducer, {
        interruptPendingTools: true,
      })
      this.providerTurnSnapshotEmitted = true
      if (!completion.interruptedToolCallIds.isEmpty) {
        log.warn('provider turn snapshot interrupted pending tools', {
          toolCallIds: completion.interruptedToolCallIds,
        })
      }
      this.onProviderTurnSnapshot(completion.snapshot)
    } catch (error) {
      log.warn('provider turn snapshot completion failed', {
        error: AppError.getMessage(error),
      })
    }
  }

  private readSessionId(): Nullable<string> {
    const candidate = (this.ctx as { sessionId?: unknown }).sessionId
    if (!isString(candidate)) return null

    const trimmed = candidate.trim()
    return trimmed || null
  }

  private buildToolFailureResult(
    error: string,
    reason: string,
    toolName: string,
    options: ToolFailureBuildOptions = {}
  ): ToolFailureResult {
    return buildStructuredToolFailureResult(error, reason, toolName, options)
  }

  private readProviderToolArgs(
    toolName: string,
    args: unknown
  ):
    | { ok: true; args: Record<string, unknown> }
    | { ok: false; reason: string; result: ToolFailureResult } {
    if (!isPresent(args)) return { ok: true, args: {} }
    if (isPlainObject(args)) return { ok: true, args: args as Record<string, unknown> }

    const receivedType = this.describeProviderToolArgsType(args)
    const reason = `Tool arguments for "${toolName}" must be a JSON object; received ${receivedType}.`
    return {
      ok: false,
      reason,
      result: this.buildToolFailureResult('schema_validation_failed', reason, toolName, {
        code: 'VALIDATION',
        details: {
          receivedType,
          schemaIssues: [{ path: '', message: reason }],
        },
        nextActions: [
          '重建 args：读取当前可见工具 schema，只传 schema.properties 声明的字段。',
          '不要把整段 JSON、数组或自然语言字符串作为工具参数；工具参数必须是 object。',
          '如果参数流像是截断或串行化错误，重新发起该工具调用。',
        ],
      }),
    }
  }

  private describeProviderToolArgsType(value: unknown): string {
    if (!isPresent(value)) return 'null'
    if (isArray(value)) return 'array'
    return typeof value
  }

  private applyRepeatedFailureBatchGuard(results: ToolResult[]): void {
    const currentResults = results.slice(this.failureBatchResultCursor)
    this.failureBatchResultCursor = results.length
    if (currentResults.isEmpty) {
      this.loopGuard.recordFailureBatch([])
      return
    }

    const failureBatch = this.toLoopGuardFailureBatch(currentResults)
    const message = this.loopGuard.recordFailureBatch(failureBatch)
    if (!message || currentResults.isEmpty) return

    const target = currentResults[0]!
    const reason = [target.error, `[loop guard] ${message}`].filter(isString).join('\n\n')
    const guardedResult = this.buildToolFailureResult('tool_loop_guard', reason, target.toolName)
    target.result = guardedResult
    target.modelResult = guardedResult
  }

  private toLoopGuardFailureBatch(
    results: readonly ToolResult[]
  ): Array<{ toolName: string; error: string }> {
    if (results.isEmpty) return []

    const failures: Array<{ toolName: string; error: string }> = []
    for (const result of results) {
      if (!result.error || this.isLoopGuardBlockedResult(result)) return []
      failures.push({
        toolName: result.toolName,
        error: result.error,
      })
    }
    return failures
  }

  private isLoopGuardBlockedResult(result: ToolResult): boolean {
    const record = isPlainObject(result.result) ? result.result : null
    const error = isString(record?.error) ? record.error : ''
    return [
      'context_recall_required_before_edit',
      'tool_cancelled',
      'tool_blocked',
      'tool_denied',
      'tool_loop_guard',
      'tool_unavailable',
    ].includes(error)
  }

  private captureOrchestratorSnapshot(): LooseOptional<OrchestratorRuntimeSnapshot> {
    const snapshot = this.ctx.orchestrator?.getSnapshot()
    return snapshot ? cloneOrchestratorSnapshot(snapshot) : null
  }
}

export { ReflectToolCallToolName, SerialToolChainToolName, TimedToolCallToolName }
export type { ToolExecutorEvents }
