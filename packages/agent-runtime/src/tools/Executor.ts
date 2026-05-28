import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import {
  type AgentEvent,
  type BrowserCaptureScreenshotOptions,
  type BrowserLoginDetection,
  type BrowserScreenshotArtifact,
  type ChatContextEvidenceRecord,
  type ChatRuntimeEvent,
  ChatRuntimeEvents,
  type StreamToolCallPayload,
  type StreamToolResultEffects,
  type UserActionCard,
} from '@velaros/core/types'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { contextEvidenceLedger } from '../agent/ContextEvidenceLedger'
import { cloneOrchestratorSnapshot, type OrchestratorRuntimeSnapshot } from '../orchestration'

import type {
  ToolExecutionPrepared,
  ToolExecutionPolicyContext,
  ToolExecutionPolicyRegistry,
  ToolFailureResult,
} from './ExecutionPolicy'
import { ToolExecutionPolicy } from './ExecutionPolicy'
import { resolveToolResultMeta } from './result-effects'

const log = logRuntime.tag('ToolExecutor')
const TimedToolCallToolName = 'call_tool_with_timeout'
const MaxTimedToolCallTimeoutMs = 10 * 60 * 1_000
const AutomaticBrowserScreenshotLoginConfidenceThreshold = 0.62
const BrowserScreenFollowupTools = new Set([
  'enter_browser_site',
  'browser_show_page',
  'browser_get_page_state',
  'browser_inspect_page',
  'browser_query_elements',
  'browser_get_page_diagnostics',
  'browser_get_element_bounds',
  'browser_perform_target_action',
  'browser_navigate_page',
  'browser_scroll_page',
  'browser_type_text',
  'browser_press_key',
  'browser_move_mouse',
  'browser_click_coordinates',
  'browser_wait_for_selector',
  'browser_set_viewport',
  'browser_set_page_zoom',
  'browser_read_page_storage',
  'browser_evaluate_script',
  'browser_extract_table',
  'browser_extract_list',
  'browser_paginate_extract',
  'browser_run_recipe_skeleton',
  'browser_rerun_recipe_from_run',
])

interface ToolExecutorEvents {
  emitRuntime(event: ChatRuntimeEvent): void
  emitNotice(event: Extract<AgentEvent, { type: 'notice' }>): void
  emitToolStart?(payload: StreamToolCallPayload): void
  emitToolDone(payload: {
    toolCallId: string
    result: unknown
    error?: string
    effects?: StreamToolResultEffects
    evidence?: ChatContextEvidenceRecord[]
  }): void
}

interface ToolResultModelImage {
  data: string
  mediaType: 'image/png' | 'image/jpeg'
  artifact: BrowserScreenshotArtifact
}

interface BrowserLoginGateMetadata {
  prompted: boolean
  approved: boolean
  reason: string
  beforePath: string
  beforeRelativePath: string
  beforeCapturedAt: number
  afterPath?: string
  afterRelativePath?: string
  afterCapturedAt?: number
  afterCaptureError?: string
  cardId?: string
  decisionMessage: Nullable<string>
  detection: BrowserLoginDetection
}

interface TimedToolCallInput {
  toolName: string
  args: Record<string, unknown>
  timeoutMs: number
  reason: Nullable<string>
}

type TimedToolCallParseResult =
  | { ok: true; input: TimedToolCallInput }
  | { ok: false; reason: string }

type TimedToolCallExecutionResult =
  | { status: 'completed'; result: ToolResult; elapsedMs: number }
  | { status: 'timeout'; result: ToolResult; elapsedMs: number }

type NestedToolCallResult =
  | { status: 'blocked'; result: ToolResult }
  | { status: 'completed'; result: ToolResult; elapsedMs: number }
  | { status: 'timeout'; result: ToolResult; elapsedMs: number }

interface ActiveToolExecutionContext {
  toolName: string
  args: Record<string, unknown>
  isConcurrencySafe: boolean
  toolContext: ToolExecutionPolicyContext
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
 * ToolExecutor — 工具执行编排器
 *
 * 设计来源：Claude Code StreamingToolExecutor
 *
 * 核心思路：
 * 1. 工具在 stream 进来时立即开始执行，不等 LLM stream 结束
 * 2. 并发安全（isConcurrencySafe=true）的工具之间可以并行
 * 3. 有副作用的工具（isConcurrencySafe=false）必须串行执行
 * 4. 结果按工具接收顺序输出，保证消息历史一致性
 * 5. sibling error：某个工具出错时，取消其他正在执行的工具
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

  constructor(
    ctx: ToolExecutionPolicyContext,
    events: ToolExecutorEvents,
    /**
     * 第三个参数兼容两种形态：
     * - 传入 `ToolExecutionPolicy`：直接复用宿主已有的策略实例，避免每轮 new 一个；
     *   `SoloLoop` / `QueryTurn` 在生产路径都走这条，policy 是无状态的所以共享安全。
     * - 传入 `ToolExecutionPolicyRegistry`：保留旧契约，主要给单测使用。
     */
    policyOrRegistry: ToolExecutionPolicy | ToolExecutionPolicyRegistry
  ) {
    this.ctx = ctx
    this.events = events
    this.executionPolicy =
      policyOrRegistry instanceof ToolExecutionPolicy
        ? policyOrRegistry
        : new ToolExecutionPolicy(policyOrRegistry)
    // sibling abort controller — child of parent signal
    // 当某个工具出错时只取消兄弟工具，不影响整个 agent
    this.siblingAbort = new AbortController()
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
    const pending: PendingTool = {
      toolCallId,
      toolName,
      args: pendingArgs,
      isConcurrencySafe,
      orchestratorSnapshot: this.captureOrchestratorSnapshot(),
      status: 'queued',
    }
    this.tools.push(pending)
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

  public getTerminalError(): LooseOptional<AppError> {
    return this.terminalError
  }

  /** 是否还有未完成的工具 */
  get hasPending(): boolean {
    return this.tools.some((t) => t.status !== 'done')
  }

  // ─── 内部 ───────────────────────────────────────────────────────────────────

  // 两阶段调度：先把所有可立即并发的安全工具放出去，然后再尝试调度需要独占的非安全工具。
  // 旧版 FIFO + break 会让 [unsafe1, safe1, safe2] 退化成全程串行（unsafe1 入流后 safe1/safe2 都被认为不可与之并发）；
  // 拆分两遍后，无任何执行中工具时 safe1/safe2 先并发起跑，等它们空闲后 unsafe1 再独占执行。
  // 仍保留“unsafe 工具运行期间不调度任何新工具”的不变量，因为不安全工具按合约不允许任何并发邻居。
  private drainQueue(): void {
    for (const tool of this.tools) {
      if (tool.status !== 'queued') continue
      if (!tool.isConcurrencySafe) continue
      if (!this.canRun(true)) continue
      this.execute(tool)
    }

    for (const tool of this.tools) {
      if (tool.status !== 'queued') continue
      if (tool.isConcurrencySafe) continue
      if (!this.canRun(false)) break
      this.execute(tool)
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
      if (tool.toolName === TimedToolCallToolName) {
        result = await this.runTimedToolCall(tool, toolAbort)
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
      const rawAppError = AppError.from(err)
      const orchestratorMessage = activeExecutionContext
        ? this.executionPolicy.describeOrchestratorError(err, activeExecutionContext.toolContext)
        : null
      const appError = orchestratorMessage
        ? new AppError(
            rawAppError.code,
            `${rawAppError.message}\n${orchestratorMessage}`,
            rawAppError
          )
        : rawAppError
      // 把工具失败回灌到 coding session：这样 deduper 能识别"模型忽视 hint 反复
      // 撞同样错误"的模式，下次同参数重试时直接拦截升级提示，省掉一次内核往返。
      if (activeExecutionContext) {
        this.executionPolicy.recordFailure({
          toolName: activeExecutionContext.toolName,
          args: activeExecutionContext.args,
          error: appError,
          toolContext: activeExecutionContext.toolContext,
        })
      }
      result = {
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        result: this.executionPolicy.buildExecutionFailureResult(
          activeExecutionContext?.toolName ?? tool.toolName,
          appError
        ),
        error: appError.message,
      }

      // 有副作用的工具出错时广播取消兄弟工具
      if (
        this.executionPolicy.shouldAbortSiblings({
          toolName: activeExecutionContext?.toolName ?? tool.toolName,
          error: appError,
          isConcurrencySafe: activeExecutionContext?.isConcurrencySafe ?? tool.isConcurrencySafe,
        })
      ) {
        this.siblingErrored = true
        this.siblingErrorName = activeExecutionContext?.toolName ?? tool.toolName
        this.siblingAbort.abort('sibling_error')
      }
      terminalError = this.executionPolicy.isTerminalExecutionError(appError) ? appError : null
      if (terminalError && !this.terminalError) {
        this.terminalError = terminalError
      }
      // 终止级别错误（用户拒绝确认 / EXECUTION_ABORTED 等）必须立刻取消所有兄弟工具：
      // shouldAbortSiblings 可能因为 isConcurrencySafe 等启发式条件返回 false，
      // 但终止类错误一旦出现就不应再让其他工具继续跑下去。
      if (terminalError && !this.siblingAbort.signal.aborted) {
        this.siblingErrored = true
        this.siblingErrorName = activeExecutionContext?.toolName ?? tool.toolName
        this.siblingAbort.abort('terminal_error')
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

  private async runTimedToolCall(
    wrapperTool: PendingTool,
    toolAbort: AbortController
  ): Promise<ToolResult> {
    if (!this.isTimedToolTargetVisible(wrapperTool.toolName)) {
      const unavailable = `Tool is not available in the current model turn: ${wrapperTool.toolName}`
      return this.buildTimedToolFailure(wrapperTool, {
        error: 'tool_unavailable',
        reason: unavailable,
        targetToolName: wrapperTool.toolName,
      })
    }

    const wrapperDecision = this.executionPolicy.prepareExecution({
      toolCallId: wrapperTool.toolCallId,
      toolName: wrapperTool.toolName,
      args: wrapperTool.args,
      baseContext: this.ctx,
      abortSignal: toolAbort.signal,
      orchestratorSnapshot: wrapperTool.orchestratorSnapshot,
    })
    if (!wrapperDecision.allowed) {
      return {
        toolCallId: wrapperTool.toolCallId,
        toolName: wrapperTool.toolName,
        error: wrapperDecision.error,
        result: this.executionPolicy.buildBlockedFailureResult(
          wrapperTool.toolName,
          wrapperDecision.error,
          this.ctx
        ),
      }
    }

    const parsed = this.parseTimedToolCallInput(wrapperTool.args)
    if (!parsed.ok) {
      return this.buildTimedToolFailure(wrapperTool, {
        error: 'tool_call_invalid',
        reason: parsed.reason,
        targetToolName: TimedToolCallToolName,
      })
    }

    const { toolName, args, timeoutMs, reason } = parsed.input
    if (toolName === TimedToolCallToolName) {
      return this.buildTimedToolFailure(wrapperTool, {
        error: 'tool_call_invalid',
        reason: `${TimedToolCallToolName} cannot call itself.`,
        targetToolName: toolName,
        timeoutMs,
      })
    }

    if (!this.isTimedToolTargetVisible(toolName)) {
      const unavailable = `Tool is not available in the current model turn: ${toolName}`
      return this.buildTimedToolFailure(wrapperTool, {
        error: 'tool_unavailable',
        reason: unavailable,
        targetToolName: toolName,
        timeoutMs,
      })
    }

    const startedAt = Date.now()
    const nestedExecution = await this.executeNestedToolCall({
      wrapperTool,
      toolName,
      args,
      timeoutMs,
      toolAbort,
    })
    if (nestedExecution.status === 'blocked') {
      return {
        ...nestedExecution.result,
        result: {
          ...(isPlainObject(nestedExecution.result.result)
            ? (nestedExecution.result.result as Record<string, unknown>)
            : { result: nestedExecution.result.result }),
          wrapperToolName: wrapperTool.toolName,
          timeoutMs,
          timedOut: false,
        },
      }
    }

    if (nestedExecution.status === 'timeout') {
      const message = `Tool "${toolName}" exceeded timeout (${timeoutMs}ms).`
      return {
        toolCallId: wrapperTool.toolCallId,
        toolName: wrapperTool.toolName,
        error: message,
        result: {
          error: 'tool_timeout',
          reason:
            `${message} The tool abort signal was triggered; decide whether to retry with a larger timeout, wait for observable side effects, or stop this path.`,
          toolName,
          wrapperToolName: wrapperTool.toolName,
          timeoutMs,
          elapsedMs: nestedExecution.elapsedMs,
          timedOut: true,
          requestedReason: toNullable(reason),
          nextActions: [
            `Retry ${TimedToolCallToolName} with a larger timeoutMs if ${toolName} is expected to finish soon.`,
            'Use wait_for_observation if the nested tool started work that can be observed separately.',
            'Stop or choose a different approach if the nested tool appears stuck.',
          ],
        },
      }
    }

    return {
      toolCallId: wrapperTool.toolCallId,
      toolName: wrapperTool.toolName,
      result: {
        ok: true,
        toolName,
        wrapperToolName: wrapperTool.toolName,
        timeoutMs,
        elapsedMs: Date.now() - startedAt,
        requestedReason: toNullable(reason),
        result: nestedExecution.result.result,
      },
    }
  }

  private async executeNestedToolCall(input: {
    wrapperTool: PendingTool
    toolName: string
    args: Record<string, unknown>
    timeoutMs: number
    toolAbort: AbortController
  }): Promise<NestedToolCallResult> {
    const nestedTool: PendingTool = {
      toolCallId: `${input.wrapperTool.toolCallId}:nested`,
      toolName: input.toolName,
      args: input.args,
      isConcurrencySafe: this.executionPolicy.resolveConcurrencySafe(input.toolName, input.args),
      orchestratorSnapshot: input.wrapperTool.orchestratorSnapshot,
      status: 'executing',
    }
    const decision = this.executionPolicy.prepareExecution({
      toolCallId: nestedTool.toolCallId,
      toolName: nestedTool.toolName,
      args: nestedTool.args,
      baseContext: this.ctx,
      abortSignal: input.toolAbort.signal,
      orchestratorSnapshot: nestedTool.orchestratorSnapshot,
    })
    if (!decision.allowed) {
      return {
        status: 'blocked',
        result: {
          toolCallId: input.wrapperTool.toolCallId,
          toolName: input.wrapperTool.toolName,
          error: decision.error,
          result: this.executionPolicy.buildBlockedFailureResult(
            nestedTool.toolName,
            decision.error,
            this.ctx
          ),
        },
      }
    }

    this.events.emitToolStart?.({
      toolCallId: nestedTool.toolCallId,
      toolName: nestedTool.toolName,
      args: nestedTool.args,
      categoryId: this.executionPolicy.getToolCategoryId(nestedTool.toolName) || undefined,
    })
    const execution = await this.executePreparedToolWithTimeout(
      nestedTool,
      decision.prepared,
      input.timeoutMs,
      input.toolAbort
    )
    if (execution.status === 'timeout') {
      return execution
    }

    return {
      ...execution,
      result: this.finalizeResult(nestedTool, execution.result),
    }
  }

  private parseTimedToolCallInput(args: Record<string, unknown>): TimedToolCallParseResult {
    const rawToolName = args.toolName
    if (!isString(rawToolName) || rawToolName.trim().isEmpty) {
      return { ok: false, reason: 'toolName must be a non-empty string.' }
    }

    const rawArgs = args.args
    if (isPresent(rawArgs) && !isPlainObject(rawArgs)) {
      return { ok: false, reason: 'args must be an object when provided.' }
    }

    const rawTimeoutMs = args.timeoutMs
    if (!isNumber(rawTimeoutMs) || !Number.isFinite(rawTimeoutMs) || rawTimeoutMs <= 0) {
      return { ok: false, reason: 'timeoutMs must be a positive number of milliseconds.' }
    }

    const timeoutMs = Math.min(Math.floor(rawTimeoutMs), MaxTimedToolCallTimeoutMs)
    const rawReason = args.reason
    return {
      ok: true,
      input: {
        toolName: rawToolName.trim(),
        args: isPlainObject(rawArgs) ? { ...(rawArgs as Record<string, unknown>) } : {},
        timeoutMs,
        reason: isString(rawReason) && !rawReason.trim().isEmpty ? rawReason.trim() : null,
      },
    }
  }

  private isTimedToolTargetVisible(toolName: string): boolean {
    const visibleToolNames = this.ctx.getCurrentVisibleToolNames?.()
    if (!visibleToolNames || visibleToolNames.length === 0) {
      return true
    }

    return visibleToolNames.includes(toolName)
  }

  private buildTimedToolFailure(
    wrapperTool: PendingTool,
    input: {
      error: string
      reason: string
      targetToolName: string
      timeoutMs?: number
    }
  ): ToolResult {
    return {
      toolCallId: wrapperTool.toolCallId,
      toolName: wrapperTool.toolName,
      error: input.reason,
      result: {
        error: input.error,
        reason: input.reason,
        toolName: input.targetToolName,
        wrapperToolName: wrapperTool.toolName,
        timeoutMs: toNullable(input.timeoutMs),
        timedOut: false,
      },
    }
  }

  private async executePreparedToolWithTimeout(
    tool: PendingTool,
    prepared: ToolExecutionPrepared,
    timeoutMs: number,
    toolAbort: AbortController
  ): Promise<TimedToolCallExecutionResult> {
    const timers = new TimerScope({ name: `ToolExecutor.${TimedToolCallToolName}` })
    const startedAt = Date.now()
    const execution = this.executePreparedTool(tool, prepared, tool.args, tool.toolName)
    const timeout = new Promise<TimedToolCallExecutionResult>((resolve) => {
      timers.after(
        timeoutMs,
        () => {
          const message = `Tool "${tool.toolName}" exceeded timeout (${timeoutMs}ms).`
          const result: ToolResult = {
            toolCallId: tool.toolCallId,
            toolName: tool.toolName,
            error: message,
            result: {
              error: 'tool_timeout',
              reason: message,
              toolName: tool.toolName,
              timeoutMs,
              elapsedMs: Date.now() - startedAt,
              timedOut: true,
            },
          }
          this.finalizeResult(tool, result)
          resolve({
            status: 'timeout',
            result,
            elapsedMs: Date.now() - startedAt,
          })
          toolAbort.abort(`tool_timeout:${tool.toolName}:${timeoutMs}`)
        },
        { unref: true }
      )
    })

    try {
      const result = await Promise.race([
        execution.then((toolResult) => ({
          status: 'completed' as const,
          result: toolResult,
          elapsedMs: Date.now() - startedAt,
        })),
        timeout,
      ])
      if (result.status === 'timeout') {
        execution.catch((error) => {
          const appError = AppError.from(error)
          log.warn('nested tool settled after timeout', {
            toolName: tool.toolName,
            code: appError.code,
          })
        })
      }
      return result
    } finally {
      timers.dispose()
    }
  }

  private async executePreparedTool(
    tool: PendingTool,
    prepared: ToolExecutionPrepared,
    args: Record<string, unknown> | undefined,
    toolName: string
  ): Promise<ToolResult> {
    const output = await this.executionPolicy.executePrepared(prepared, args, toolName)
    const modelScreenshot = this.extractModelFacingBrowserScreenshot(tool, output)
    let result: ToolResult = {
      toolCallId: tool.toolCallId,
      toolName: tool.toolName,
      result: modelScreenshot?.result ?? output,
      modelImage: toOptional(modelScreenshot?.modelImage),
    }
    const automaticScreenshot = await this.captureScreenFirstBrowserScreenshot(tool)
    if (automaticScreenshot) {
      result = {
        ...result,
        result: this.attachAutomaticScreenshotMetadata(
          result.result,
          automaticScreenshot.metadata
        ),
        modelImage: toOptional(automaticScreenshot.modelImage),
      }
    }
    return result
  }

  private shouldCaptureScreenFirstBrowserScreenshot(tool: PendingTool): boolean {
    return (
      this.ctx.browserControlMode === 'screen-first' &&
      BrowserScreenFollowupTools.has(tool.toolName) &&
      this.ctx.browser.isActive()
    )
  }

  private async captureScreenFirstBrowserScreenshot(tool: PendingTool): Promise<
    Nullable<{
      metadata: Record<string, unknown>
      modelImage?: ToolResultModelImage
    }>
  > {
    if (!this.shouldCaptureScreenFirstBrowserScreenshot(tool)) {
      return null
    }

    try {
      this.events.emitRuntime(ChatRuntimeEvents.phase('capturing-browser-screenshot'))
      const firstArtifact = await this.ctx.browser.captureScreenshot(
        this.buildAutomaticBrowserScreenshotOptions(tool)
      )
      if (!this.shouldSendAutomaticBrowserScreenshot(firstArtifact)) {
        return null
      }

      const loginGate = await this.maybeWaitForBrowserLogin(firstArtifact)
      const artifact =
        loginGate?.approved
          ? await this.capturePostLoginBrowserScreenshot(tool, firstArtifact, loginGate)
          : firstArtifact

      return {
        metadata: this.buildAutomaticBrowserScreenshotMetadata(artifact, loginGate),
        modelImage: optionalWhenLazy(artifact.modelImage, () => ({
                data: artifact.modelImage!.data,
                mediaType: artifact.modelImage!.mediaType,
                artifact,
              })),
      }
    } catch (error) {
      const appError = AppError.from(error)
      log.warn('automatic browser screenshot failed', {
        toolName: tool.toolName,
        code: appError.code,
      })
      return {
        metadata: {
          ok: false,
          source: 'screen-first-browser-control',
          reason: appError.message,
        },
      }
    }
  }

  private shouldSendAutomaticBrowserScreenshot(artifact: BrowserScreenshotArtifact): boolean {
    const diff = artifact.diff
    if (!diff) {
      return true
    }

    return diff.changed || diff.reason === 'first-capture'
  }

  private buildAutomaticBrowserScreenshotOptions(
    tool: PendingTool,
    suffix?: string
  ): BrowserCaptureScreenshotOptions {
    const suffixPart = suffix ? `-${suffix}` : ''

    return buildBrowserScreenshotOptions({
      path: `artifacts/screenshots/auto/${this.safeArtifactName(tool.toolName)}${suffixPart}-${Date.now()}.png`,
      modelFacing: true,
      compareWithPrevious: true,
    })
  }

  private buildAutomaticBrowserScreenshotMetadata(
    artifact: BrowserScreenshotArtifact,
    loginGate: Nullable<BrowserLoginGateMetadata>
  ): Record<string, unknown> {
    return {
      ok: true,
      source: 'screen-first-browser-control',
      url: artifact.url,
      path: artifact.path,
      relativePath: artifact.relativePath,
      width: artifact.width,
      height: artifact.height,
      bytes: artifact.bytes,
      capturedAt: artifact.capturedAt,
      capture: toOptional(artifact.capture),
      metadata: artifact.metadata,
      diff: artifact.diff,
      loginGate,
      modelImage: artifact.modelImage
        ? {
            mediaType: artifact.modelImage.mediaType,
            path: toOptional(artifact.modelImage.path),
            relativePath: toOptional(artifact.modelImage.relativePath),
            width: artifact.modelImage.width,
            height: artifact.modelImage.height,
            bytes: artifact.modelImage.bytes,
            sourceWidth: artifact.modelImage.sourceWidth,
            sourceHeight: artifact.modelImage.sourceHeight,
            scale: artifact.modelImage.scale,
            quality: artifact.modelImage.quality,
            coordinateMap: toOptional(artifact.modelImage.coordinateMap),
          }
        : null,
    }
  }

  private extractModelFacingBrowserScreenshot(
    tool: PendingTool,
    output: unknown
  ): Nullable<{
    result: unknown
    modelImage: ToolResultModelImage
  }> {
    if (tool.toolName !== 'browser_capture_screenshot' || !this.isBrowserScreenshotArtifact(output)) {
      return null
    }

    const modelImage = output.modelImage
    if (!modelImage || !isNonBlankString(modelImage.data)) {
      return null
    }

    const mediaType = modelImage.mediaType
    if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') {
      return null
    }

    return {
      result: {
        ...output,
        modelImage: this.buildBrowserScreenshotModelImageMetadata(modelImage),
      },
      modelImage: {
        data: modelImage.data,
        mediaType,
        artifact: output,
      },
    }
  }

  private isBrowserScreenshotArtifact(value: unknown): value is BrowserScreenshotArtifact {
    if (!isPlainObject(value)) {
      return false
    }

    return (
      isString(value.url) &&
      isString(value.path) &&
      isString(value.relativePath) &&
      isNumber(value.width) &&
      isNumber(value.height) &&
      isNumber(value.bytes) &&
      isNumber(value.capturedAt)
    )
  }

  private buildBrowserScreenshotModelImageMetadata(
    modelImage: NonNullable<BrowserScreenshotArtifact['modelImage']>
  ): Record<string, unknown> {
    return Object.fromEntries(Object.entries(modelImage).filter(([key]) => key !== 'data'))
  }

  private async capturePostLoginBrowserScreenshot(
    tool: PendingTool,
    beforeArtifact: BrowserScreenshotArtifact,
    loginGate: BrowserLoginGateMetadata
  ): Promise<BrowserScreenshotArtifact> {
    try {
      this.events.emitRuntime(ChatRuntimeEvents.phase('capturing-browser-screenshot'))
      const artifact = await this.ctx.browser.captureScreenshot(
        this.buildAutomaticBrowserScreenshotOptions(tool, 'after-login')
      )

      loginGate.afterPath = artifact.path
      loginGate.afterRelativePath = artifact.relativePath
      loginGate.afterCapturedAt = artifact.capturedAt

      return artifact
    } catch (error) {
      const appError = AppError.from(error)
      loginGate.reason = 'post-login-screenshot-failed'
      loginGate.afterCaptureError = appError.message
      log.warn('post-login browser screenshot failed', {
        code: appError.code,
      })
      return beforeArtifact
    }
  }

  private async maybeWaitForBrowserLogin(
    artifact: BrowserScreenshotArtifact
  ): Promise<Nullable<BrowserLoginGateMetadata>> {
    const detection = this.readBlockingBrowserLoginDetection(artifact)
    if (!detection) {
      return null
    }

    const base: BrowserLoginGateMetadata = {
      prompted: false,
      approved: false,
      reason: 'login-detected',
      beforePath: artifact.path,
      beforeRelativePath: artifact.relativePath,
      beforeCapturedAt: artifact.capturedAt,
      decisionMessage: null,
      detection,
    }

    const card = this.buildBrowserLoginActionCard(artifact, detection)
    this.events.emitRuntime(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await this.ctx.execution!.awaitConfirmationDecision(
      `${card.title}\n\n${card.description}`,
      this.ctx.abortSignal,
      {
        requireManualApproval: true,
        userActionCards: [card],
      }
    )

    return {
      ...base,
      prompted: true,
      approved: decision.approved,
      reason: decision.approved ? 'user-completed-login' : 'user-skipped-login',
      cardId: card.id,
      decisionMessage: toNullable(decision.message),
    }
  }

  private readBlockingBrowserLoginDetection(
    artifact: BrowserScreenshotArtifact
  ): Nullable<BrowserLoginDetection> {
    const detection = artifact.metadata?.login
    if (!detection?.requiresLogin) {
      return null
    }

    if (detection.confidence < AutomaticBrowserScreenshotLoginConfidenceThreshold) {
      return null
    }

    return detection
  }

  private buildBrowserLoginActionCard(
    artifact: BrowserScreenshotArtifact,
    detection: BrowserLoginDetection
  ): UserActionCard {
    const createdAt = Date.now()
    const host = this.describeBrowserHost(artifact.url)
    const confidence = `${Math.round(detection.confidence * 100)}%`
    const signals = detection.signals.slice(0, 3).join('、')
    const signalText = signals ? `检测信号：${signals}。` : detection.reason

    return {
      id: `user-action-card:browser-login:${this.safeArtifactName(host)}:${createdAt}`,
      title: '需要登录后继续',
      description: `我检测到 ${host} 可能停在登录、验证或会话过期页面（置信度 ${confidence}）。请在左侧浏览器完成登录，然后点“已完成登录，继续”。${signalText}`,
      tone: 'warning',
      icon: 'warning',
      blocking: true,
      actions: [
        {
          kind: 'acknowledge',
          label: '已完成登录，继续',
          completedLabel: '继续',
          icon: 'confirm',
          disableAfterClick: false,
        },
        {
          kind: 'reject',
          label: '跳过/无法登录',
          completedLabel: '已跳过',
          icon: 'reject',
          disableAfterClick: false,
          input: {
            placeholder: '可选：说明无法登录的原因',
            required: false,
            maxLength: 500,
          },
        },
      ],
      createdAt,
    }
  }

  private describeBrowserHost(url: string): string {
    try {
      const parsed = new URL(url)
      return parsed.host || parsed.hostname || url
    } catch (error) {
      log.warn('failed to parse browser host', { error, url })
      return url || '当前页面'
    }
  }

  private attachAutomaticScreenshotMetadata(
    result: unknown,
    automaticScreenshot: Record<string, unknown>
  ): unknown {
    if (isPlainObject(result)) {
      return {
        ...result,
        automaticScreenshot,
      }
    }

    return {
      result,
      automaticScreenshot,
    }
  }

  private safeArtifactName(toolName: string): string {
    return toolName.replace(/[^a-z0-9_-]+/gi, '-').slice(0, 80) || 'browser-tool'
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

export { TimedToolCallToolName }
export type { ToolExecutorEvents }
