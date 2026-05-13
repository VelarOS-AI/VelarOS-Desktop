import type { ToolPermission } from '@velaros/core/types'

export type OrchestratorMode = 'off' | 'on'

export type OrchestratorPhase = 'Discovery' | 'Replay' | 'Mutate' | 'Verify' | 'Synthesis'

export type OrchestratorRuntimeStatus = 'active' | 'paused' | 'failed' | 'completed'

export type ToolEffectKind =
  | 'read'
  | 'write'
  | 'execute'
  | 'memory'
  | 'browser'
  | 'plan'
  | 'transaction_inspect'

export type MemoryToolAccess = 'read' | 'write'

export interface ToolEffectDescriptor {
  /** 粗粒度副作用类型；最终准入仍由 allowToolInPhase 决定。 */
  effectKind: ToolEffectKind
  /** memory 工具的读/写方向；仅当 effectKind='memory' 时有意义。 */
  memoryAccess?: MemoryToolAccess
  /** 是否可能读取任意工作区/source 内容，而不是只查看本轮事务产物。 */
  canReadArbitrarySource?: boolean
  /** 是否会修改工作区。 */
  canMutateWorkspace?: boolean
  /** 是否只读取显式事务 scope。 */
  transactionScoped?: boolean
  /** 当前调用声明的事务 scope。 */
  scopedTransactionIds?: string[]
  /** 是否是 prepare/apply 之间的事务校验。 */
  preApplyValidation?: boolean
  /** 是否是未走 workspace transaction 的写入能力。 */
  nonTransactionalWorkspaceWrite?: boolean
  /** 是否在 orchestrator mode 下整体禁用。 */
  disabledInOrchestrator?: boolean
  /**
   * 弱提示：resolver 可以表达工具通常适合哪些阶段。
   * 这不构成权限，且不得跳过 allowToolInPhase 的批准/拒绝。
   */
  phaseHints?: OrchestratorPhase[]
  /** 给 ledger / 错误文案的简短解释。 */
  reason?: string
}

export interface OrchestratorRuntimeSnapshot {
  mode: OrchestratorMode
  phase: OrchestratorPhase
  phaseRunId: string
  workUnitId?: string
  status?: OrchestratorRuntimeStatus
  lastStablePhase?: OrchestratorPhase
  lastError?: string | null
  pendingUserAction?: string | null
  activeTransactionId?: string | null
  sessionTransactionIds?: string[]
  rolledBackTransactionIds?: string[]
}

export interface PhaseToolTrace {
  toolCallId: string
  toolName: string
  phase: OrchestratorPhase
  phaseRunId: string
  workUnitId?: string
  effect: ToolEffectDescriptor
  allowed: boolean
  reason?: string
  redacted: boolean
  truncated: boolean
  truncatedReason?: string
  recordedAt: string
}

export interface OrchestrationTraceLedger {
  recordToolTrace(trace: PhaseToolTrace): void
  listToolTraces?(): PhaseToolTrace[]
}

export interface ToolOrchestratorApi {
  getSnapshot(): OrchestratorRuntimeSnapshot
  recordTrace?(trace: PhaseToolTrace): void
  listToolTraces?(): PhaseToolTrace[]
  bindActiveTransaction?(transactionId: string): void
  markTransactionApplied?(transactionId: string): void
  markTransactionRolledBack?(transactionId: string): void
}

export interface OrchestratorPolicyToolContext {
  orchestrator?: Pick<ToolOrchestratorApi, 'recordTrace' | 'getSnapshot'> | null
}

export interface OrchestratorPolicyTool {
  permissions?: readonly ToolPermission[]
  resolveToolEffect?: (
    input: any,
    ctx: any
  ) => LooseOptional<ToolEffectDescriptor>
}

function cloneStringArray(value: string[] | undefined): string[] | undefined {
  return value ? [...value] : undefined
}

export function cloneOrchestratorSnapshot(
  snapshot: OrchestratorRuntimeSnapshot
): OrchestratorRuntimeSnapshot {
  return {
    ...snapshot,
    sessionTransactionIds: cloneStringArray(snapshot.sessionTransactionIds),
    rolledBackTransactionIds: cloneStringArray(snapshot.rolledBackTransactionIds),
  }
}

export class InMemoryOrchestrationTraceLedger implements OrchestrationTraceLedger {
  private readonly traces: PhaseToolTrace[] = []

  recordToolTrace(trace: PhaseToolTrace): void {
    this.traces.push({
      ...trace,
      effect: {
        ...trace.effect,
        scopedTransactionIds: cloneStringArray(trace.effect.scopedTransactionIds),
        phaseHints: trace.effect.phaseHints ? [...trace.effect.phaseHints] : undefined,
      },
    })
  }

  listToolTraces(): PhaseToolTrace[] {
    return this.traces.map((trace) => ({
      ...trace,
      effect: {
        ...trace.effect,
        scopedTransactionIds: cloneStringArray(trace.effect.scopedTransactionIds),
        phaseHints: trace.effect.phaseHints ? [...trace.effect.phaseHints] : undefined,
      },
    }))
  }
}

export class OrchestratorRuntimeState implements ToolOrchestratorApi {
  private snapshot: OrchestratorRuntimeSnapshot

  constructor(
    initial: Partial<OrchestratorRuntimeSnapshot> & Pick<OrchestratorRuntimeSnapshot, 'phaseRunId'>,
    private readonly ledger: OrchestrationTraceLedger = new InMemoryOrchestrationTraceLedger()
  ) {
    this.snapshot = {
      mode: initial.mode ?? 'off',
      phase: initial.phase ?? 'Discovery',
      phaseRunId: initial.phaseRunId,
      workUnitId: initial.workUnitId,
      status: initial.status ?? 'active',
      lastStablePhase: initial.lastStablePhase ?? initial.phase ?? 'Discovery',
      lastError: initial.lastError ?? null,
      pendingUserAction: initial.pendingUserAction ?? null,
      activeTransactionId: initial.activeTransactionId ?? null,
      sessionTransactionIds: cloneStringArray(initial.sessionTransactionIds) ?? [],
      rolledBackTransactionIds: cloneStringArray(initial.rolledBackTransactionIds) ?? [],
    }
  }

  getSnapshot(): OrchestratorRuntimeSnapshot {
    return cloneOrchestratorSnapshot(this.snapshot)
  }

  setMode(mode: OrchestratorMode): void {
    this.snapshot = { ...this.snapshot, mode }
  }

  setPhase(phase: OrchestratorPhase, phaseRunId: string, workUnitId?: string): void {
    this.snapshot = {
      ...this.snapshot,
      phase,
      phaseRunId,
      workUnitId,
      status: 'active',
      lastStablePhase: this.snapshot.phase,
      lastError: null,
      pendingUserAction: null,
    }
  }

  pause(pendingUserAction?: string): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'paused',
      lastStablePhase: this.snapshot.phase,
      pendingUserAction: pendingUserAction ?? null,
    }
  }

  fail(error: string): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'failed',
      lastStablePhase: this.snapshot.phase,
      lastError: error,
      pendingUserAction: null,
    }
  }

  complete(): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'completed',
      lastStablePhase: this.snapshot.phase,
      pendingUserAction: null,
    }
  }

  resume(phase: OrchestratorPhase = this.snapshot.lastStablePhase ?? this.snapshot.phase): void {
    this.snapshot = {
      ...this.snapshot,
      phase,
      status: 'active',
      lastError: null,
      pendingUserAction: null,
    }
  }

  recordTrace(trace: PhaseToolTrace): void {
    this.ledger.recordToolTrace(trace)
  }

  bindActiveTransaction(transactionId: string): void {
    this.snapshot = {
      ...this.snapshot,
      activeTransactionId: transactionId,
    }
  }

  markTransactionApplied(transactionId: string): void {
    this.snapshot = {
      ...this.snapshot,
      activeTransactionId:
        this.snapshot.activeTransactionId === transactionId
          ? null
          : this.snapshot.activeTransactionId,
      sessionTransactionIds: addUnique(this.snapshot.sessionTransactionIds, transactionId),
    }
  }

  markTransactionRolledBack(transactionId: string): void {
    this.snapshot = {
      ...this.snapshot,
      activeTransactionId:
        this.snapshot.activeTransactionId === transactionId
          ? null
          : this.snapshot.activeTransactionId,
      sessionTransactionIds: addUnique(this.snapshot.sessionTransactionIds, transactionId),
      rolledBackTransactionIds: addUnique(this.snapshot.rolledBackTransactionIds, transactionId),
    }
  }

  listToolTraces(): PhaseToolTrace[] {
    return this.ledger.listToolTraces?.() ?? []
  }
}

export function createOrchestratorRuntimeState(
  initial: Partial<OrchestratorRuntimeSnapshot> & Pick<OrchestratorRuntimeSnapshot, 'phaseRunId'>,
  ledger?: OrchestrationTraceLedger
): OrchestratorRuntimeState {
  return new OrchestratorRuntimeState(initial, ledger)
}

function addUnique(values: string[] | undefined, value: string): string[] {
  const next = values ? [...values] : []
  if (!next.includes(value)) {
    next.push(value)
  }
  return next
}
