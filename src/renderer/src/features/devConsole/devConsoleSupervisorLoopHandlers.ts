import type { RefObject } from 'react'

import { AppError } from '@shared/error'
import { type SelfIterationRunRecord } from '@shared/types'
import type { SetState } from '@hooks/ahooks'
import type { GlobalMessageApiRef } from '@/contexts/globalMessageRef.types'
import type { RunClosedLoopPassOptions } from '@/features/devConsole/devConsoleClosedLoopStage.utils'
import type { DevConsoleLocalStateSnapshot } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import {
  createSelfIterationSupervisorLoopPlan,
  finishSelfIterationSupervisorLoop,
  markSelfIterationSupervisorLoopDispatched,
  saveSelfIterationSupervisorLoopPlan,
  type SelfIterationSupervisorLoopPlan,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import type { SelfIterationVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'
import type { MessageKey } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface SelfIterationLedgerEnsureSlice {
  activeRun: Nullable<SelfIterationRunRecord>
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  refresh: () => Promise<void>
  snapshot: Nullable<{ resumeBrief: LooseOptional<string> }>
}

export interface CreateDevConsoleSupervisorHandlersInput {
  sessionId: string
  lockedWorkspaceRoot: Nullable<string>
  loopMaxRounds: number
  draftObjective: string
  mergeDevConsole: SetState<DevConsoleLocalStateSnapshot>
  selfIteration: SelfIterationLedgerEnsureSlice
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  runClosedLoopPass: (options?: RunClosedLoopPassOptions) => Promise<boolean>
  messageLatest: GlobalMessageApiRef
  tLatest: RefObject<(key: MessageKey, params?: Record<string, string | number>) => string>
}

export function createDevConsoleSupervisorLoopHandlers(
  input: CreateDevConsoleSupervisorHandlersInput
) {
  function commitSupervisorLoopPlan(plan: SelfIterationSupervisorLoopPlan): void {
    input.mergeDevConsole({ supervisorLoopPlan: plan })
    saveSelfIterationSupervisorLoopPlan(plan)
  }

  async function finishSupervisorLoop(
    plan: SelfIterationSupervisorLoopPlan,
    status: 'completed' | 'stopped' | 'failed',
    reason: string
  ): Promise<void> {
    const activeSelfRun = input.selfIteration.activeRun
    const nextPlan = finishSelfIterationSupervisorLoop(
      plan,
      status,
      reason,
      Date.now(),
      input.latestVerification?.traceId ?? plan.lastVerificationTraceId
    )
    commitSupervisorLoopPlan(nextPlan)

    await rendererIpc.selfIteration.appendSelfIterationEvent({
        runId: plan.runId,
        kind: status === 'failed' ? 'error' : status === 'stopped' ? 'abort' : 'note',
        title:
          status === 'completed'
            ? '监督闭环已完成'
            : status === 'stopped'
              ? '监督闭环已停止'
              : '监督闭环失败',
        summary: reason,
        payload: {
          maxRounds: plan.maxRounds,
          dispatchedRounds: plan.dispatchedRounds,
          latestVerificationTraceId: input.latestVerification?.traceId || null,
        },
      })
      .catch(() => null)

    await rendererIpc.selfIteration.updateSelfIterationRun({
        runId: plan.runId,
        status: status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : 'paused',
        phase: status === 'completed' ? 'review' : 'paused',
        currentStep: reason,
        continuationBrief: [
          input.selfIteration.snapshot?.resumeBrief ?? activeSelfRun?.continuationBrief,
          '',
          `监督闭环状态：${status}`,
          `原因：${reason}`,
        ]
          .filter((value) => !!value)
          .join('\n'),
      })
      .catch(() => null)
    await input.selfIteration.refresh().catch(() => null)
  }

  async function dispatchSupervisorLoopRound(
    plan: SelfIterationSupervisorLoopPlan,
    round: number,
    reason: string,
    runOverride?: SelfIterationRunRecord,
    opts: { clearComposer?: boolean } = {}
  ): Promise<void> {
    const run = runOverride ?? input.selfIteration.activeRun
    if (!run || run.id !== plan.runId) {
      await finishSupervisorLoop(plan, 'failed', '当前自迭代运行不可用。')
      return
    }

    input.mergeDevConsole({ isSupervisorLoopDispatching: true })
    try {
      const dispatched = await input.runClosedLoopPass({
        objective: plan.objective,
        run,
        supervisorLoop: {
          round,
          maxRounds: plan.maxRounds,
          reason,
        },
        clearComposer: opts.clearComposer ?? false,
        armAutoRepair: true,
      })

      if (!dispatched) {
        await finishSupervisorLoop(plan, 'failed', '监督闭环轮次未能发送。')
        return
      }

      const nextPlan = markSelfIterationSupervisorLoopDispatched(plan, {
        now: Date.now(),
        dispatchedRounds: round,
        lastVerificationTraceId: input.latestVerification?.traceId ?? plan.lastVerificationTraceId,
      })
      commitSupervisorLoopPlan(nextPlan)

      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: plan.runId,
          kind: 'note',
          title: '监督闭环轮次已发送',
          summary: `${round}/${plan.maxRounds}: ${reason}`,
          payload: {
            round,
            maxRounds: plan.maxRounds,
            latestVerificationTraceId: input.latestVerification?.traceId || null,
          },
        })
        .catch(() => null)
    } finally {
      input.mergeDevConsole({ isSupervisorLoopDispatching: false })
    }
  }

  async function handleStartSupervisorLoop(): Promise<void> {
    const objective = input.draftObjective.trim()
    const now = Date.now()

    if (!objective) {
      input.messageLatest.current?.open({
        title: input.tLatest.current('devConsole.objectiveRequiredTitle'),
        description: input.tLatest.current('devConsole.objectiveRequiredDescription'),
        tone: 'warning',
        showClose: true,
      })
      return
    }

    try {
      const run = await input.selfIteration.ensureRun(objective)
      const plan = createSelfIterationSupervisorLoopPlan({
        sessionId: input.sessionId,
        runId: run.id,
        workspaceRoot: input.lockedWorkspaceRoot ?? run.workspaceRoot,
        objective,
        maxRounds: input.loopMaxRounds,
        now,
      })
      commitSupervisorLoopPlan(plan)

      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: '监督闭环已启动',
          summary: objective,
          payload: {
            maxRounds: plan.maxRounds,
            sessionId: input.sessionId,
          },
        })
        .catch(() => null)

      await dispatchSupervisorLoopRound(plan, 1, '首轮监督闭环。', run, { clearComposer: true })
    } catch (error) {
      input.messageLatest.current?.open({
        title: input.tLatest.current('devConsole.supervisorLoopFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  return {
    commitSupervisorLoopPlan,
    finishSupervisorLoop,
    dispatchSupervisorLoopRound,
    handleStartSupervisorLoop,
  }
}
