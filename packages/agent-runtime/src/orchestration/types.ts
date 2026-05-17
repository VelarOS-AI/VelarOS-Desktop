import type {
  ToolCapabilitySchema,
  ToolEffectDescriptor,
  ToolPermission,
} from '@velaros/core/types'

export type OrchestratorMode = 'off' | 'on'

export type OrchestratorPhase = 'Discovery' | 'Replay' | 'Mutate' | 'Verify' | 'Synthesis'

export type OrchestratorRuntimeStatus = 'active' | 'paused' | 'failed' | 'completed'

export type ToolEffectKind = ToolEffectDescriptor['effectKind']
export type MemoryToolAccess = NonNullable<ToolEffectDescriptor['memoryAccess']>
export type { ToolEffectDescriptor } from '@velaros/core/types'

export interface OrchestratorRuntimeSnapshot {
  mode: OrchestratorMode
  phase: OrchestratorPhase
  phaseRunId: string
  workUnitId?: string
  status?: OrchestratorRuntimeStatus
  lastStablePhase?: OrchestratorPhase
  lastError?: LooseOptional<string>
  pendingUserAction?: LooseOptional<string>
  activeTransactionId?: LooseOptional<string>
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
  orchestrator?: LooseOptional<Pick<ToolOrchestratorApi, 'recordTrace' | 'getSnapshot'>>
}

export interface OrchestratorPolicyTool {
  permissions?: readonly ToolPermission[]
  capabilities?: ToolCapabilitySchema
  // `resolveToolEffect` 在调用侧的实现（ToolExecutionPolicy / system-tools 的 Tool 定义）允许 LooseOptional：
  // 既可能完全不实现（undefined），也可能实现后偶尔返回 null。这里如果只允许 `undefined`，
  // 在 ExecutionPolicy 把 `tool` 转交给 evaluator 时会因 Type 'null' is not assignable... 而 TS2322。
  // 让 policy 视图侧也允许 LooseOptional，等价于"调用方该字段可缺省 / 该函数可返回空"。
  resolveToolEffect?: LooseOptional<(input: unknown, ctx: any) => LooseOptional<ToolEffectDescriptor>>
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

  public recordToolTrace(trace: PhaseToolTrace): void {
    this.traces.push({
      ...trace,
      effect: {
        ...trace.effect,
        scopedTransactionIds: cloneStringArray(trace.effect.scopedTransactionIds),
        phaseHints: trace.effect.phaseHints ? [...trace.effect.phaseHints] : undefined,
      },
    })
  }

  public listToolTraces(): PhaseToolTrace[] {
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
      lastError: (isPresent(initial.lastError) ? initial.lastError : null),
      pendingUserAction: (isPresent(initial.pendingUserAction) ? initial.pendingUserAction : null),
      activeTransactionId: (isPresent(initial.activeTransactionId) ? initial.activeTransactionId : null),
      sessionTransactionIds: cloneStringArray(initial.sessionTransactionIds) ?? [],
      rolledBackTransactionIds: cloneStringArray(initial.rolledBackTransactionIds) ?? [],
    }
  }

  public getSnapshot(): OrchestratorRuntimeSnapshot {
    return cloneOrchestratorSnapshot(this.snapshot)
  }

  public setMode(mode: OrchestratorMode): void {
    this.snapshot = { ...this.snapshot, mode }
  }

  public setPhase(phase: OrchestratorPhase, phaseRunId: string, workUnitId?: string): void {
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

  public pause(pendingUserAction?: string): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'paused',
      lastStablePhase: this.snapshot.phase,
      pendingUserAction: (isPresent(pendingUserAction) ? pendingUserAction : null),
    }
  }

  public fail(error: string): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'failed',
      lastStablePhase: this.snapshot.phase,
      lastError: error,
      pendingUserAction: null,
    }
  }

  public complete(): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'completed',
      lastStablePhase: this.snapshot.phase,
      pendingUserAction: null,
    }
  }

  public resume(phase: OrchestratorPhase = this.snapshot.lastStablePhase ?? this.snapshot.phase): void {
    this.snapshot = {
      ...this.snapshot,
      phase,
      status: 'active',
      lastError: null,
      pendingUserAction: null,
    }
  }

  public recordTrace(trace: PhaseToolTrace): void {
    this.ledger.recordToolTrace(trace)
  }

  public bindActiveTransaction(transactionId: string): void {
    this.snapshot = {
      ...this.snapshot,
      activeTransactionId: transactionId,
    }
  }

  public markTransactionApplied(transactionId: string): void {
    this.snapshot = {
      ...this.snapshot,
      activeTransactionId:
        this.snapshot.activeTransactionId === transactionId
          ? null
          : this.snapshot.activeTransactionId,
      sessionTransactionIds: addUnique(this.snapshot.sessionTransactionIds, transactionId),
    }
  }

  public markTransactionRolledBack(transactionId: string): void {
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

  public listToolTraces(): PhaseToolTrace[] {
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
