import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type {
  AgentEvent,
  ChatContextEvidenceRecord,
  StreamToolResultEffects,
} from '@velaros/core/types'

import { contextEvidenceLedger } from '../agent/ContextEvidenceLedger'
import { cloneOrchestratorSnapshot, type OrchestratorRuntimeSnapshot } from '../orchestration'

import type {
  ToolExecutionPolicyContext,
  ToolExecutionPolicyRegistry,
  ToolFailureResult,
} from './ExecutionPolicy'
import { ToolExecutionPolicy } from './ExecutionPolicy'
import { resolveToolResultMeta } from './result-effects'

const log = logRuntime.tag('ToolExecutor')

interface ToolExecutorEvents {
  emitNotice(event: Extract<AgentEvent, { type: 'notice' }>): void
  emitToolDone(payload: {
    toolCallId: string
    result: unknown
    error?: string
    effects?: StreamToolResultEffects
    evidence?: ChatContextEvidenceRecord[]
  }): void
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
    args: Record<string, unknown>,
    isConcurrencySafe: boolean
  ): void {
    // TODO[主链路-47]: tool-call 从模型流进入这里；并发安全工具可并行，有副作用工具会排队串行。
    const pending: PendingTool = {
      toolCallId,
      toolName,
      args,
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
      this.ctx.abortSignal.removeEventListener('abort', parentOff)
      this.siblingAbort.signal.removeEventListener('abort', siblingOff)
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

    let result: ToolResult
    let terminalError: LooseOptional<AppError> = null
    try {
      // TODO[主链路-50]: 工具函数在这里被调用；输出会通过 emitToolDone 推给 UI，并在外层追加进下一轮模型 history。
      const output = await this.executionPolicy.executePrepared(
        decision.prepared,
        tool.args,
        tool.toolName
      )
      result = { toolCallId: tool.toolCallId, toolName: tool.toolName, result: output }
      log.info('tool execute end', {
        name: tool.toolName,
        id: tool.toolCallId,
        status: 'completed',
        durationMs: Date.now() - startedAt,
      })
    } catch (err) {
      const rawAppError = AppError.from(err)
      const orchestratorMessage = this.executionPolicy.describeOrchestratorError(
        err,
        decision.prepared.toolContext
      )
      const appError = orchestratorMessage
        ? new AppError(
            rawAppError.code,
            `${rawAppError.message}\n${orchestratorMessage}`,
            rawAppError
          )
        : rawAppError
      // 把工具失败回灌到 coding session：这样 deduper 能识别"模型忽视 hint 反复
      // 撞同样错误"的模式，下次同参数重试时直接拦截升级提示，省掉一次内核往返。
      this.executionPolicy.recordFailure({
        toolName: tool.toolName,
        args: tool.args,
        error: appError,
        toolContext: decision.prepared.toolContext,
      })
      result = {
        toolCallId: tool.toolCallId,
        toolName: tool.toolName,
        result: this.executionPolicy.buildExecutionFailureResult(tool.toolName, appError),
        error: appError.message,
      }

      // 有副作用的工具出错时广播取消兄弟工具
      if (
        this.executionPolicy.shouldAbortSiblings({
          toolName: tool.toolName,
          error: appError,
          isConcurrencySafe: tool.isConcurrencySafe,
        })
      ) {
        this.siblingErrored = true
        this.siblingErrorName = tool.toolName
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
        this.siblingErrorName = tool.toolName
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

export type { ToolExecutorEvents }
