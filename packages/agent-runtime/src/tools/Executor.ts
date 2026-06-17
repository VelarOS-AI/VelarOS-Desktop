import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import {
  type AgentEvent,
  type ChatContextEvidenceRecord,
  type ChatRuntimeEvent,
  type StreamToolCallPayload,
  type StreamToolResultEffects,
} from '@velaros/core/types'

import { contextEvidenceLedger } from '../agent/ContextEvidenceLedger'
import { ContextCodeEditRecallGuard } from '../agent/context/ContextCodeEditRecallGuard'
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
  ToolExecutionPolicyContext,
  ToolExecutionPolicyRegistry,
  ToolExecutionPrepared,
  ToolFailureResult,
} from './ExecutionPolicy'
import { ToolExecutionPolicy } from './ExecutionPolicy'
import { liftGenericModelImage } from './modelImageLift'
import { resolveToolResultMeta } from './result-effects'

const log = logRuntime.tag('ToolExecutor')

interface ToolExecutorEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitNotice(event: Extract<AgentEvent, { type: 'notice' }>): void
  emitToolStart(payload: StreamToolCallPayload): void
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
  error?: string
  evidence?: ChatContextEvidenceRecord[]
  modelImage?: ToolResultModelImage
}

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
  private readonly codeEditRecallGuard = new ContextCodeEditRecallGuard()
  private contextAttentionGuardMessages: readonly ModelMessage[] = []
  private readonly recalledContextRefs = new Set<string>()

  constructor(
    ctx: ToolExecutionPolicyContext,
    events: ToolExecutorEvents,
    /**
     * 第三个参数兼容两种形态：
     * - 传入 `ToolExecutionPolicy`：直接复用宿主已有的策略实例，避免每轮 new 一个；
     *   `SoloLoop` / `QueryTurn` 在生产路径都走这条，policy 是无状态的所以共享安全。
     * - 传入 `ToolExecutionPolicyRegistry`：保留旧契约，主要给单测使用。
     */
    policyOrRegistry: ToolExecutionPolicy | ToolExecutionPolicyRegistry,
    options: {
      contextAttentionGuard?: LooseOptional<ToolExecutorContextAttentionGuardInput>
    } = {}
  ) {
    this.ctx = ctx
    this.events = events
    this.executionPolicy =
      policyOrRegistry instanceof ToolExecutionPolicy
        ? policyOrRegistry
        : new ToolExecutionPolicy(policyOrRegistry)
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
    // 当某个工具出错时只取消兄弟工具，不影响整个 agent
    this.siblingAbort = new AbortController()
    if (options.contextAttentionGuard) {
      this.configureContextAttentionGuard(options.contextAttentionGuard)
    }
  }

  public configureContextAttentionGuard(input: ToolExecutorContextAttentionGuardInput): void {
    this.contextAttentionGuardMessages = input.providerMessages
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
    const pendingArgs = args ?? {}
    const guardDecision = this.codeEditRecallGuard.evaluate({
      messages: this.contextAttentionGuardMessages,
      toolName,
      recalledRefs: [...this.recalledContextRefs],
    })
    const pending: PendingTool = {
      toolCallId,
      toolName,
      args: pendingArgs,
      isConcurrencySafe,
      orchestratorSnapshot: this.captureOrchestratorSnapshot(),
      status: 'queued',
    }
    this.tools.push(pending)
    if (!guardDecision.allowed) {
      pending.status = 'done'
      this.finalizeResult(pending, {
        toolCallId,
        toolName,
        args: pendingArgs,
        error: guardDecision.reason,
        result: this.buildToolFailureResult(
          'context_recall_required_before_edit',
          guardDecision.reason,
          toolName
        ),
      })
      return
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

    return this.tools.filter((t) => isPresent(t.result)).map((t) => t.result!)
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
    return isConcurrencySafe && executing.every((t) => t.isConcurrencySafe)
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
      const reason = 'Cancelled by user'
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
          orchestratorSnapshot: tool.orchestratorSnapshot,
        })
        if (!decision.allowed) {
          log.warn('tool execute end', {
            name: tool.toolName,
            id: tool.toolCallId,
            status: 'blocked',
            durationMs: Date.now() - startedAt,
          })
          return this.finalizeResult(tool, {
            toolCallId: tool.toolCallId,
            toolName: tool.toolName,
            error: decision.error,
            result: this.executionPolicy.buildBlockedFailureResult(
              tool.toolName,
              decision.error,
              this.ctx
            ),
          })
        }

        // TODO[主链路-50]: 工具函数在这里被调用；输出会通过 emitToolDone 推给 UI，并在外层追加进下一轮模型 history。
        activeExecutionContext = {
          toolName: tool.toolName,
          args: tool.args,
          isConcurrencySafe: tool.isConcurrencySafe,
          toolContext: decision.prepared.toolContext,
        }
        result = await this.executePreparedTool(tool, decision.prepared, tool.args, tool.toolName)
      }
      log.info('tool execute end', {
        name: tool.toolName,
        id: tool.toolCallId,
        status: 'completed',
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

    const finalized = this.finalizeResult(tool, result)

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

  private finalizeResult(tool: PendingTool, result: ToolResult): ToolResult {
    // 提取 notice（user-action-card / workspace-auto-approval / workspace-switch / system-tool-install 等嵌在结果里）、
    // 计算 effects，清理结果字段
    const meta = resolveToolResultMeta(result.toolName, result.result, result.error)

    // 推送结果对象里提取出来的 notice 事件
    for (const notice of meta.notices) {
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
      result: meta.cleanResult,
    }
    const evidence = contextEvidenceLedger.extractToolEvidence({
      toolCallId: finalResult.toolCallId,
      toolName: finalResult.toolName,
      args: tool.args,
      result: finalResult.result,
      error: finalResult.error,
      effects: meta.effects,
    })
    if (evidence.length) {
      finalResult.evidence = evidence
    }
    if (finalResult.toolName === 'recall_context' && !finalResult.error) {
      const ref = tool.args.ref
      if (isString(ref)) this.recalledContextRefs.add(ref)
    }
    tool.result = finalResult

    this.events.emitToolDone({
      toolCallId: finalResult.toolCallId,
      result: finalResult.result,
      error: finalResult.error,
      effects: meta.effects,
      evidence: finalResult.evidence,
    })
    return finalResult
  }

  private buildToolFailureResult(
    error: string,
    reason: string,
    toolName: string
  ): ToolFailureResult {
    return {
      error,
      reason,
      toolName,
    }
  }

  private captureOrchestratorSnapshot(): LooseOptional<OrchestratorRuntimeSnapshot> {
    const snapshot = this.ctx.orchestrator?.getSnapshot()
    return snapshot ? cloneOrchestratorSnapshot(snapshot) : null
  }
}

export { ReflectToolCallToolName, SerialToolChainToolName, TimedToolCallToolName }
export type { ToolExecutorEvents }
