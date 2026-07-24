// 域：执行观测 span 的**生产侧端口**（宪章 §11 span 模型的产 span 接缝；D6 端口纪律）。
//
// 这是注入执行三件套与 runner 的可选 `spanRecorder` 端口的类型契约与默认实现。设计铁律（对齐任务
// D6 与 §10 UX 铁律）：
//   - **纯旁路**：产 span 是执行主路的旁支——端口缺省即整链 no-op（web 桥零观测零付费，pi 判据），
//     任一 span 操作失败**绝不**冒泡进执行主路（默认实现在每个动词内隔离并吞掉异常）。
//   - **调用方零 spanId 记账**：run→turn→{model,tool,memory,policy} 的父子指针由 scope 内部管理，
//     生产侧（SoloLoop / ToolExecutor）只声明「开一个什么 span」，拿回一个非抛出 handle 供收敛。
//   - **只落已完成 span**：进行中 span 驻 recorder 内存，收敛才 emit + 校验 + 落账本（读侧无半态）。
import { logRuntime } from '@velaros/core/logger'
import type { ExecutionSpan, ExecutionSpanStatus, ModelSpan, ToolSpan } from '@velaros/kernel-protocol'

import { ExecutionSpanLedger, type SpanLedgerWarn } from './ExecutionSpanLedger'
import { ExecutionSpanRecorder } from './ExecutionSpanRecorder'
import { PromptAuditLedger, type PromptAuditRecord } from './prompt-audit'

const log = logRuntime.tag('ExecutionSpanScope')

/** D4 outcome 镜像 memory span 的稳定伪 runId（会话级审计，非某次 agent run）。 */
const OUTCOME_MIRROR_RUN_ID = 'attention-outcome'

/**
 * D4：注意力 outcome 回学的旁路镜像端口（宿主把回学信号镜像成 memory span 求持久可审计）。
 * 与 {@link ExecutionSpanScopeFactory}（runner 侧）分离——本端口的消费者是上下文注意力 registry。
 */
export interface ExecutionSpanOutcomeMirror {
  recordAttentionOutcomeMirror(
    sessionId: string,
    input: { blockId: string; found: boolean; retainedUtility: Nullable<number> }
  ): void
}

// ── 生产侧端口契约（Ring0 接缝形状） ─────────────────────────────────────────────────

/** 一条 tool span 的收敛产出。`errorCode` 成功用 null。 */
export interface ToolSpanOutcome {
  status: ExecutionSpanStatus
  errorCode: Nullable<string>
}

/** 一条进行中 tool span 的 handle。`end` 契约上**绝不抛出**（默认实现内部隔离）。 */
export interface ToolSpanHandle {
  end(outcome: ToolSpanOutcome): void
}

/**
 * tool span 开启器——注入执行三件套（ToolExecutor）的**窄端口**。
 *
 * ToolExecutor 只依赖这一个动词：不认 runId / parentSpanId（那些由绑定本开启器的 turn scope 内部持有），
 * 令执行器与观测账本的树形记账解耦。缺省（`undefined`）= 该执行器不产 tool span。
 */
export interface ToolSpanOpener {
  /** 开一条挂在当前 turn 下的 tool span；观测停用或开启失败返回 null（执行器据此跳过收敛）。 */
  beginToolSpan(input: {
    toolCallId: string
    toolName: string
    toolCategoryId: Nullable<string>
  }): Nullable<ToolSpanHandle>
}

/** 一条 model span 的收敛产出（D5：usage 挂在此确定 turn 的 model span 上，无 null turn）。 */
export interface ModelSpanOutcome {
  status: ExecutionSpanStatus
  finishReason: Nullable<string>
  tokensIn: Nullable<number>
  tokensOut: Nullable<number>
  costUsd: Nullable<number>
  /**
   * 请求指纹（Ring0 `ProviderRequestFingerprint.id`，与 context-replays 对齐）。仅在回合收敛后才可知
   * （拼装期计算），故 open 时置 null、收敛时 patch 补上。缺席用 null。
   */
  requestFingerprint: Nullable<string>
}

/** 一条进行中 model span 的 handle。`end` 契约上绝不抛出。 */
export interface ModelSpanHandle {
  end(outcome: ModelSpanOutcome): void
}

/**
 * turn 级 scope：一次 provider 生成回合内 model / tool / memory / policy span 的来源。
 *
 * 继承 {@link ToolSpanOpener} 令其可直接注入 ToolExecutor 作 tool span 开启器。
 */
export interface TurnSpanScope extends ToolSpanOpener {
  /** 开本轮 provider 请求的 model span（挂本确定 turn；usage 在 end 时补上）。 */
  beginModelSpan(input: {
    provider: string
    model: string
    requestFingerprint: Nullable<string>
  }): Nullable<ModelSpanHandle>
  /** 记一条 policy 点事件 span（收编 control-plane ledger 决策）。 */
  recordPolicySpan(input: { name: string; source: string; action: string; reason: string }): void
  /** 记一条 memory 点事件 span（召回/采集的观测投影）。 */
  recordMemorySpan(input: {
    name: string
    operation: 'recall' | 'capture'
    ref: Nullable<string>
    found: Nullable<boolean>
  }): void
  /**
   * D3：把本回合的**重内容**（系统提示词全文 / promptSegments / recalledMemories）写进 prompt 审计侧信道
   * （独立文件，靠 `requestFingerprint` 关联回本回合 model span）。span 侧只留指标 + 指纹保持轻/高频；
   * 无 sidecar 装配（`resolvePromptAuditPath` 缺席）时 no-op。**绝不进会话账本**。
   */
  recordPromptAudit(input: {
    requestFingerprint: Nullable<string>
    systemPrompt: string
    promptSegments: readonly unknown[]
    skippedPromptSegments: readonly unknown[]
    recalledMemories: readonly unknown[]
  }): void
  /** 收敛本 turn span。 */
  end(outcome: { status: ExecutionSpanStatus }): void
}

/** run 级 scope：一次完整 agent 执行的根，派生 turn scope。 */
export interface RunSpanScope {
  beginTurn(input: {
    turn: number
    roleId: Nullable<string>
    model: Nullable<string>
  }): TurnSpanScope
  end(outcome: { status: ExecutionSpanStatus }): void
}

/**
 * 注入 runner 的可选 span 端口（`spanRecorder?`）。缺省 = 无观测（零付费）。
 *
 * runner（SoloLoop）每次执行 `beginRun` 得到一个 run scope；其余生产侧只经 scope 派生，不碰账本/recorder。
 */
export interface ExecutionSpanScopeFactory {
  beginRun(input: {
    runId: string
    sessionId: string
    rootInputId: Nullable<string>
    /** 子 Agent 身份/角色名（主 Agent 根 run 用 null）——令独立顶层 run 在同会话多 run 树里可辨识。 */
    agentName: Nullable<string>
    /** 派发来源（子 Agent 的父角色/派发链；主 Agent 根 run 用 null）。 */
    dispatchSource: Nullable<string>
  }): RunSpanScope
}

// ── 默认实现：账本落盘 scope 工厂（Ring1，宿主装配） ──────────────────────────────────

/** 无观测时的静默 tool 开启器（生产侧无需分支——始终拿到一个可调用对象或直接 null）。 */
const NOOP_TOOL_OPENER: ToolSpanOpener = { beginToolSpan: () => null }

/** {@link LedgerExecutionSpanScopeFactory} 装配依赖。 */
export interface LedgerExecutionSpanScopeFactoryDeps {
  /** 每会话执行账本文件路径（数据根下与 session ledger 平行目录）。 */
  resolveLedgerPath: (sessionId: string) => string
  /**
   * D3：每会话 prompt 审计侧信道文件路径（与 span 账本物理平行，如 `execution-spans/<id>.prompts.jsonl`）。
   * 缺省关闭——`recordPromptAudit` 降级 no-op（不装配 sidecar = 不落重内容）。
   */
  resolvePromptAuditPath?: (sessionId: string) => string
  /** 非致命恢复事件回落（尾行修复等）；缺省进 warn 日志。 */
  warn?: SpanLedgerWarn
  now?: () => number
  nextSpanId?: () => string
}

/**
 * 账本落盘的 span scope 工厂——把生产侧 scope 动词桥到 {@link ExecutionSpanRecorder} +
 * {@link ExecutionSpanLedger}（旁账本，每会话一文件 append-only）。
 *
 * 失败隔离是**唯一边界**：每个生产侧动词内 try/catch 吞异常（best-effort warn），故 SoloLoop /
 * ToolExecutor 侧可直呼不设防（对齐「code like one author，不散落 try/catch」）。账本按会话缓存句柄、
 * 每条 span fsync 落盘；`drain` / `close` 供宿主 dispose 与探针读回前排空。
 */
export class LedgerExecutionSpanScopeFactory
  implements ExecutionSpanScopeFactory, ExecutionSpanOutcomeMirror
{
  private readonly resolveLedgerPath: (sessionId: string) => string
  private readonly resolvePromptAuditPath: Nullable<(sessionId: string) => string>
  private readonly warn: SpanLedgerWarn
  private readonly now: () => number
  private readonly nextSpanId: Nullable<() => string>
  /** 每会话账本句柄（懒开，缓存复用；一个会话多次 run 追加同一文件）。 */
  private readonly ledgers = new Map<string, Promise<ExecutionSpanLedger>>()
  /** 每会话 prompt 审计侧信道句柄（D3；懒开，缓存复用）。 */
  private readonly promptAuditLedgers = new Map<string, Promise<PromptAuditLedger>>()

  constructor(deps: LedgerExecutionSpanScopeFactoryDeps) {
    this.resolveLedgerPath = deps.resolveLedgerPath
    this.resolvePromptAuditPath = deps.resolvePromptAuditPath ?? null
    this.warn = deps.warn ?? ((message, detail) => log.debug(message, detail))
    this.now = deps.now ?? (() => Date.now())
    this.nextSpanId = deps.nextSpanId ?? null
  }

  public beginRun(input: {
    runId: string
    sessionId: string
    rootInputId: Nullable<string>
    agentName: Nullable<string>
    dispatchSource: Nullable<string>
  }): RunSpanScope {
    // 账本 append 为 fire-and-forget（sink 友好，产 span 侧零 await）；失败吞掉不冒泡。
    const append = (span: ExecutionSpan): void => {
      const ledger = this.ledgerFor(input.sessionId)
      void ledger
        .then((handle) => handle.append(span))
        .catch((error) => this.warn('execution span append failed', { error: String(error) }))
    }
    const recorder = new ExecutionSpanRecorder({
      emit: append,
      now: this.now,
      ...(this.nextSpanId ? { nextSpanId: this.nextSpanId } : {}),
    })
    // D3：prompt 审计写路径（同 fire-and-forget 纪律）；未装配 sidecar 时为 null → recordPromptAudit no-op。
    const promptAuditAppend = this.resolvePromptAuditPath
      ? (record: PromptAuditRecord): void => {
          const ledger = this.promptAuditLedgerFor(input.sessionId)
          void ledger
            .then((handle) => handle.append(record))
            .catch((error) => this.warn('prompt audit append failed', { error: String(error) }))
        }
      : null
    return new LedgerRunSpanScope(recorder, input, this.warn, this.now, promptAuditAppend)
  }

  /**
   * D4：注意力 outcome 回学的旁路镜像——把一条 block outcome 只写成 memory span 落同一会话执行账本
   * （**只写不读**：运行时 LRU registry 保持权威，本镜像仅求持久可审计）。会话级审计，`parentSpanId:null`、
   * 稳定伪 runId `attention-outcome`；失败隔离（吞异常不伤回学热路径）。
   */
  public recordAttentionOutcomeMirror(
    sessionId: string,
    input: { blockId: string; found: boolean; retainedUtility: Nullable<number> }
  ): void {
    try {
      const append = (span: ExecutionSpan): void => {
        const ledger = this.ledgerFor(sessionId)
        void ledger
          .then((handle) => handle.append(span))
          .catch((error) => this.warn('outcome mirror span append failed', { error: String(error) }))
      }
      const recorder = new ExecutionSpanRecorder({
        emit: append,
        now: this.now,
        ...(this.nextSpanId ? { nextSpanId: this.nextSpanId } : {}),
      })
      recorder.record(
        {
          category: 'memory',
          parentSpanId: null,
          runId: OUTCOME_MIRROR_RUN_ID,
          sessionId,
          name: 'attention-outcome',
          operation: 'recall',
          ref: input.blockId,
          found: null,
          retainedUtility: null,
        },
        { patch: { found: input.found, retainedUtility: input.retainedUtility } }
      )
    } catch (error) {
      this.warn('outcome mirror span failed', { error: String(error) })
    }
  }

  /** 排空所有已入队写（供探针在读回前调用）。 */
  public async drain(): Promise<void> {
    await Promise.all([
      ...[...this.ledgers.values()].map(async (ledger) => (await ledger).drain()),
      ...[...this.promptAuditLedgers.values()].map(async (ledger) => (await ledger).drain()),
    ])
  }

  /** 排空并关闭所有账本句柄（供宿主 dispose）。 */
  public async close(): Promise<void> {
    const pending = [...this.ledgers.values()]
    const pendingPrompt = [...this.promptAuditLedgers.values()]
    this.ledgers.clear()
    this.promptAuditLedgers.clear()
    await Promise.all([
      ...pending.map(async (ledger) => (await ledger).close()),
      ...pendingPrompt.map(async (ledger) => (await ledger).close()),
    ])
  }

  private ledgerFor(sessionId: string): Promise<ExecutionSpanLedger> {
    const existing = this.ledgers.get(sessionId)
    if (existing) return existing
    const opened = ExecutionSpanLedger.open(this.resolveLedgerPath(sessionId), this.warn)
    this.ledgers.set(sessionId, opened)
    return opened
  }

  private promptAuditLedgerFor(sessionId: string): Promise<PromptAuditLedger> {
    const existing = this.promptAuditLedgers.get(sessionId)
    if (existing) return existing
    const resolve = this.resolvePromptAuditPath
    if (!resolve) throw new Error('prompt audit path resolver not configured')
    const opened = PromptAuditLedger.open(resolve(sessionId), this.warn)
    this.promptAuditLedgers.set(sessionId, opened)
    return opened
  }
}

// ── scope 实现（父子指针内部记账，动词内失败隔离） ────────────────────────────────────

class LedgerRunSpanScope implements RunSpanScope {
  private readonly runSpan: ReturnType<ExecutionSpanRecorder['open']>

  constructor(
    private readonly recorder: ExecutionSpanRecorder,
    private readonly run: {
      runId: string
      sessionId: string
      rootInputId: Nullable<string>
      agentName: Nullable<string>
      dispatchSource: Nullable<string>
    },
    private readonly warn: SpanLedgerWarn,
    private readonly now: () => number,
    /** D3：prompt 审计侧信道写入器（fire-and-forget）；缺省 null → recordPromptAudit no-op。 */
    private readonly promptAuditAppend: Nullable<(record: PromptAuditRecord) => void>
  ) {
    this.runSpan = this.recorder.open({
      category: 'run',
      parentSpanId: null,
      runId: run.runId,
      sessionId: run.sessionId,
      name: 'agent-run',
      rootInputId: run.rootInputId,
      agentName: run.agentName,
      dispatchSource: run.dispatchSource,
    })
  }

  public beginTurn(input: {
    turn: number
    roleId: Nullable<string>
    model: Nullable<string>
  }): TurnSpanScope {
    const turnSpan = this.safe(
      () =>
        this.recorder.open({
          category: 'turn',
          parentSpanId: this.runSpan.spanId,
          runId: this.run.runId,
          sessionId: this.run.sessionId,
          name: `turn-${input.turn}`,
          turn: input.turn,
          roleId: input.roleId,
          model: input.model,
        }),
      'begin turn span'
    )
    return new LedgerTurnSpanScope(this.recorder, this.run, turnSpan, this.warn, {
      turnMeta: { turn: input.turn, roleId: input.roleId, model: input.model },
      now: this.now,
      promptAuditAppend: this.promptAuditAppend,
    })
  }

  public end(outcome: { status: ExecutionSpanStatus }): void {
    this.safe(() => this.runSpan.end({ status: outcome.status }), 'end run span')
  }

  private safe<T>(fn: () => T, label: string): Nullable<T> {
    try {
      return fn()
    } catch (error) {
      this.warn(`execution span scope: ${label} failed`, { error: String(error) })
      return null
    }
  }
}

interface LedgerTurnSpanScopeDeps {
  /** 本 turn 的元数据，供 D3 prompt 审计记录带上（span 侧已单独记，此处审计侧信道复用）。 */
  turnMeta: { turn: number; roleId: Nullable<string>; model: Nullable<string> }
  now: () => number
  /** D3：prompt 审计写入器（fire-and-forget）；null → recordPromptAudit no-op。 */
  promptAuditAppend: Nullable<(record: PromptAuditRecord) => void>
}

class LedgerTurnSpanScope implements TurnSpanScope {
  constructor(
    private readonly recorder: ExecutionSpanRecorder,
    private readonly run: { runId: string; sessionId: string },
    /** turn span handle；开启失败为 null 时本 scope 整体降级 no-op。 */
    private readonly turnSpan: Nullable<ReturnType<ExecutionSpanRecorder['open']>>,
    private readonly warn: SpanLedgerWarn,
    private readonly deps: LedgerTurnSpanScopeDeps
  ) {}

  public beginModelSpan(input: {
    provider: string
    model: string
    requestFingerprint: Nullable<string>
  }): Nullable<ModelSpanHandle> {
    if (!this.turnSpan) return null
    const parentSpanId = this.turnSpan.spanId
    const open = this.safe(
      () =>
        this.recorder.open({
          category: 'model',
          parentSpanId,
          runId: this.run.runId,
          sessionId: this.run.sessionId,
          name: 'provider-request',
          provider: input.provider,
          model: input.model,
          requestFingerprint: input.requestFingerprint,
          finishReason: null,
        }),
      'begin model span'
    )
    if (!open) return null
    return {
      end: (outcome) =>
        this.safe(
          () =>
            open.end({
              status: outcome.status,
              metrics: {
                tokensIn: outcome.tokensIn,
                tokensOut: outcome.tokensOut,
                costUsd: outcome.costUsd,
              },
              patch: {
                finishReason: outcome.finishReason,
                requestFingerprint: outcome.requestFingerprint,
              } satisfies Partial<ModelSpan>,
            }),
          'end model span'
        ),
    }
  }

  public beginToolSpan(input: {
    toolCallId: string
    toolName: string
    toolCategoryId: Nullable<string>
  }): Nullable<ToolSpanHandle> {
    if (!this.turnSpan) return null
    const parentSpanId = this.turnSpan.spanId
    const open = this.safe(
      () =>
        this.recorder.open({
          category: 'tool',
          parentSpanId,
          runId: this.run.runId,
          sessionId: this.run.sessionId,
          name: input.toolName,
          toolCallId: input.toolCallId,
          toolName: input.toolName,
          toolCategoryId: input.toolCategoryId,
          errorCode: null,
        }),
      'begin tool span'
    )
    if (!open) return null
    return {
      end: (outcome) =>
        this.safe(
          () =>
            open.end({
              status: outcome.status,
              patch: { errorCode: outcome.errorCode } satisfies Partial<ToolSpan>,
            }),
          'end tool span'
        ),
    }
  }

  public recordPolicySpan(input: {
    name: string
    source: string
    action: string
    reason: string
  }): void {
    if (!this.turnSpan) return
    const parentSpanId = this.turnSpan.spanId
    this.safe(
      () =>
        this.recorder.record({
          category: 'policy',
          parentSpanId,
          runId: this.run.runId,
          sessionId: this.run.sessionId,
          name: input.name,
          source: input.source,
          action: input.action,
          reason: input.reason,
        }),
      'record policy span'
    )
  }

  public recordMemorySpan(input: {
    name: string
    operation: 'recall' | 'capture'
    ref: Nullable<string>
    found: Nullable<boolean>
  }): void {
    if (!this.turnSpan) return
    const parentSpanId = this.turnSpan.spanId
    this.safe(
      () =>
        this.recorder.record(
          {
            category: 'memory',
            parentSpanId,
            runId: this.run.runId,
            sessionId: this.run.sessionId,
            name: input.name,
            operation: input.operation,
            ref: input.ref,
            found: null,
            retainedUtility: null,
          },
          { patch: { found: input.found } }
        ),
      'record memory span'
    )
  }

  public recordPromptAudit(input: {
    requestFingerprint: Nullable<string>
    systemPrompt: string
    promptSegments: readonly unknown[]
    skippedPromptSegments: readonly unknown[]
    recalledMemories: readonly unknown[]
  }): void {
    const append = this.deps.promptAuditAppend
    if (!append) return
    this.safe(
      () =>
        append({
          capturedAt: this.deps.now(),
          sessionId: this.run.sessionId,
          runId: this.run.runId,
          requestFingerprint: input.requestFingerprint,
          turn: this.deps.turnMeta.turn,
          roleId: this.deps.turnMeta.roleId,
          model: this.deps.turnMeta.model,
          systemPrompt: input.systemPrompt,
          promptSegments: input.promptSegments,
          skippedPromptSegments: input.skippedPromptSegments,
          recalledMemories: input.recalledMemories,
        }),
      'record prompt audit'
    )
  }

  public end(outcome: { status: ExecutionSpanStatus }): void {
    if (!this.turnSpan) return
    const turnSpan = this.turnSpan
    this.safe(() => turnSpan.end({ status: outcome.status }), 'end turn span')
  }

  private safe<T>(fn: () => T, label: string): Nullable<T> {
    try {
      return fn()
    } catch (error) {
      this.warn(`execution span scope: ${label} failed`, { error: String(error) })
      return null
    }
  }
}

export { NOOP_TOOL_OPENER }
