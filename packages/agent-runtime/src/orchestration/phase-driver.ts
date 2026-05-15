import { AppError } from '@velaros/core/error'

import type { OrchestratorPhase } from './types'
import { type OrchestratorRuntimeState } from './types'

const LEGAL_FORWARD_TRANSITIONS: Record<OrchestratorPhase, OrchestratorPhase[]> = {
  Discovery: ['Replay'],
  Replay: ['Mutate'],
  Mutate: ['Verify'],
  Verify: ['Synthesis', 'Mutate'],
  Synthesis: [],
}

export interface OrchestratorPhaseTransition {
  from: OrchestratorPhase
  to: OrchestratorPhase
  reason?: string
}

export class OrchestratorPhaseDriver {
  constructor(private readonly runtime: OrchestratorRuntimeState) {}

  advance(to: OrchestratorPhase, phaseRunId: string, reason?: string): OrchestratorPhaseTransition {
    const snapshot = this.runtime.getSnapshot()
    const allowed = LEGAL_FORWARD_TRANSITIONS[snapshot.phase]?.includes(to) ?? false
    if (!allowed) {
      throw new AppError(
        'VALIDATION',
        `Illegal orchestrator phase transition: ${snapshot.phase} -> ${to}`,
        undefined,
        { from: snapshot.phase, to, reason }
      )
    }

    this.runtime.setPhase(to, phaseRunId, snapshot.workUnitId)
    return {
      from: snapshot.phase,
      to,
      reason,
    }
  }

  resetToDiscovery(phaseRunId: string, reason?: string): OrchestratorPhaseTransition {
    const snapshot = this.runtime.getSnapshot()
    this.runtime.setPhase('Discovery', phaseRunId, snapshot.workUnitId)
    return {
      from: snapshot.phase,
      to: 'Discovery',
      reason,
    }
  }

  pause(pendingUserAction?: string): void {
    this.runtime.pause(pendingUserAction)
  }

  fail(error: string): void {
    this.runtime.fail(error)
  }

  complete(): void {
    this.runtime.complete()
  }
}
