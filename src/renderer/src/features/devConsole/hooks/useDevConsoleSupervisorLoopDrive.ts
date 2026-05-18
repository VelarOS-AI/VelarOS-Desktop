import { type MutableRefObject, useEffect } from 'react'

import type { ChatRunStatus } from '@hooks/chat'
import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import type { createDispatchSelfIterationPrompt } from '@/features/devConsole/devConsoleSelfIterationDispatch'
import type { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import type { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import {
  clearPendingSelfIterationRestartResume,
  readPendingSelfIterationRestartResume,
} from '@/features/devConsole/selfIteration/selfIterationRestartResume'
import {
  clearSelfIterationSupervisorLoopPlan,
  evaluateSelfIterationSupervisorLoop,
  isSelfIterationSupervisorLoopActive,
  markSelfIterationSupervisorLoopDispatched,
  readSelfIterationSupervisorLoopPlan,
  type SelfIterationSupervisorLoopPlan,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import type { SelfIterationVerificationEvidence } from '@/features/devConsole/selfIteration/selfIterationVerification'
import { rendererIpc } from '@/ipc'

type MergeDevConsole = ReturnType<typeof useDevConsoleLocalState>[1]

export interface UseDevConsoleSupervisorLoopDriveInput {
  currentSessionId: string
  mergeDevConsole: MergeDevConsole
  supervisorLoopIsActive: boolean
  currentSupervisorLoopPlan: Nullable<SelfIterationSupervisorLoopPlan>
  activeSelfRun: ReturnType<typeof useSelfIterationLedger>['activeRun']
  supervisorLoopTick: number
  canShowPromotionIntentMerge: boolean
  runtimeStatus: ChatRunStatus
  isStreaming: boolean
  isSendingSelfCommand: boolean
  isPreparingClosedLoop: boolean
  isSupervisorLoopDispatching: boolean
  isRestartingSelf: boolean
  selfIterationIsMutating: boolean
  selfTargetIsMutating: boolean
  targetInspectionIsInspecting: boolean
  latestVerification: Nullable<SelfIterationVerificationEvidence>
  latestVerificationFailed: boolean
  latestPromotionIntent: unknown
  autoRepairPlanStatus: Nullable<string>
  handledSupervisorLoopDecisionRef: MutableRefObject<Nullable<string>>
  consumedRestartResumeRef: MutableRefObject<Nullable<string>>
  dispatchSupervisorLoopRound: (
    plan: SelfIterationSupervisorLoopPlan,
    nextRound: number,
    reason: string
  ) => Promise<void>
  finishSupervisorLoop: (
    plan: SelfIterationSupervisorLoopPlan,
    outcome: 'stopped' | 'completed' | 'failed',
    reason: string
  ) => Promise<void>
  commitSupervisorLoopPlan: (plan: SelfIterationSupervisorLoopPlan) => void
  dispatchSelfIterationPrompt: ReturnType<typeof createDispatchSelfIterationPrompt>
  selfIteration: Pick<
    ReturnType<typeof useSelfIterationLedger>,
    'abortRun' | 'refresh'
  >
  stopTargetAfterInterruption: (
    reason: string
  ) => Promise<{ ok: boolean; skipped: boolean; message?: string }>
  stopStreaming: () => void
}

export interface UseDevConsoleSupervisorLoopDriveResult {
  handleStopSupervisorLoop: () => Promise<void>
  handleAbortSelfRun: () => Promise<void>
}

/** Supervisor plan restore/tick/decision effects plus stop/abort handlers that cooperate with target runtime teardown. */
export function useDevConsoleSupervisorLoopDrive(
  input: UseDevConsoleSupervisorLoopDriveInput
): UseDevConsoleSupervisorLoopDriveResult {
    const objectAssemblySource80 = input
  const { currentSessionId, mergeDevConsole, supervisorLoopIsActive, currentSupervisorLoopPlan, activeSelfRun, supervisorLoopTick, canShowPromotionIntentMerge, runtimeStatus, isStreaming, isSendingSelfCommand } = objectAssemblySource80
  const { isPreparingClosedLoop, isSupervisorLoopDispatching, isRestartingSelf, selfIterationIsMutating, selfTargetIsMutating, targetInspectionIsInspecting, latestVerification, latestVerificationFailed, latestPromotionIntent, autoRepairPlanStatus } = objectAssemblySource80
  const { handledSupervisorLoopDecisionRef, consumedRestartResumeRef, dispatchSupervisorLoopRound, finishSupervisorLoop, commitSupervisorLoopPlan, dispatchSelfIterationPrompt, selfIteration, stopTargetAfterInterruption, stopStreaming } = objectAssemblySource80
  const timers = useTimerScope('useDevConsoleSupervisorLoopDrive')

  useEffect(() => {
    const restored = readSelfIterationSupervisorLoopPlan()
    mergeDevConsole((prev) =>
      restored?.sessionId === currentSessionId && restored
        ? { supervisorLoopPlan: restored, loopMaxRounds: restored.maxRounds }
        : { supervisorLoopPlan: restored, loopMaxRounds: prev.loopMaxRounds }
    )
  }, [currentSessionId, mergeDevConsole])

  useEffect(() => {
    if (!supervisorLoopIsActive || !currentSupervisorLoopPlan?.lastDispatchAt) {
      return
    }

    const elapsed = Date.now() - currentSupervisorLoopPlan.lastDispatchAt
    const remaining = 2_700 - elapsed
    if (remaining <= 0) {
      return
    }

    const timeout = timers.after(
      remaining,
      () => {
        mergeDevConsole((prev) => ({ supervisorLoopTick: prev.supervisorLoopTick + 1 }))
      },
      { label: 'selfIteration.supervisorLoopTick' }
    )

    return () => {
      timeout.cancel()
    }
  }, [currentSupervisorLoopPlan?.lastDispatchAt, mergeDevConsole, supervisorLoopIsActive, timers])

  useEffect(() => {
    if (!supervisorLoopIsActive || !currentSupervisorLoopPlan || !activeSelfRun) {
      return
    }

    const pendingRestartResume = readPendingSelfIterationRestartResume()
    if (
      pendingRestartResume?.sessionId === currentSessionId &&
      pendingRestartResume.runId === activeSelfRun.id
    ) {
      return
    }
    if (canShowPromotionIntentMerge) {
      return
    }

    const decision = evaluateSelfIterationSupervisorLoop({
      plan: currentSupervisorLoopPlan,
      runtimeStatus,
      isStreaming,
      isBusy:
        isSendingSelfCommand ||
        isPreparingClosedLoop ||
        isSupervisorLoopDispatching ||
        isRestartingSelf ||
        selfIterationIsMutating ||
        selfTargetIsMutating ||
        targetInspectionIsInspecting,
      latestVerification,
      latestVerificationFailed,
      modelCompletionRequested: !!latestPromotionIntent,
      autoRepairStatus: autoRepairPlanStatus,
      now: Date.now(),
    })

    if (decision.kind === 'wait') {
      return
    }

    const decisionKey = [
      currentSupervisorLoopPlan.runId,
      currentSupervisorLoopPlan.dispatchedRounds,
      currentSupervisorLoopPlan.lastDispatchAt,
      latestVerification?.traceId ?? 'none',
      runtimeStatus,
      autoRepairPlanStatus ?? 'none',
      decision.kind,
    ].join(':')
    if (handledSupervisorLoopDecisionRef.current === decisionKey) {
      return
    }
    handledSupervisorLoopDecisionRef.current = decisionKey

    if (decision.kind === 'dispatch-next') {
      void dispatchSupervisorLoopRound(
        currentSupervisorLoopPlan,
        decision.nextRound,
        decision.reason
      )
      return
    }

    void finishSupervisorLoop(
      currentSupervisorLoopPlan,
      decision.kind === 'complete' ? 'completed' : 'failed',
      decision.reason
    )
  }, [
    activeSelfRun,
    autoRepairPlanStatus,
    canShowPromotionIntentMerge,
    currentSessionId,
    currentSupervisorLoopPlan,
    dispatchSupervisorLoopRound,
    finishSupervisorLoop,
    handledSupervisorLoopDecisionRef,
    isPreparingClosedLoop,
    isRestartingSelf,
    isSendingSelfCommand,
    isStreaming,
    isSupervisorLoopDispatching,
    latestPromotionIntent,
    latestVerification,
    latestVerificationFailed,
    runtimeStatus,
    selfIterationIsMutating,
    selfTargetIsMutating,
    supervisorLoopIsActive,
    supervisorLoopTick,
    targetInspectionIsInspecting,
  ])

  useEffect(() => {
    if (
      !import.meta.env.DEV ||
      !activeSelfRun ||
      isStreaming ||
      isSendingSelfCommand ||
      isPreparingClosedLoop ||
      selfIterationIsMutating
    ) {
      return
    }

    const pendingResume = readPendingSelfIterationRestartResume()
    if (
      !pendingResume ||
      pendingResume.sessionId !== currentSessionId ||
      pendingResume.runId !== activeSelfRun.id ||
      consumedRestartResumeRef.current === pendingResume.runId
    ) {
      return
    }

    consumedRestartResumeRef.current = pendingResume.runId
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: pendingResume.prompt,
      },
    }))

    void (async () => {
      await rendererIpc.selfIteration.appendSelfIterationEvent({
          runId: pendingResume.runId,
          kind: 'resume',
          title: 'Control app restart resumed',
          summary: pendingResume.objective,
          payload: {
            sessionId: pendingResume.sessionId,
            autoDispatch: pendingResume.autoDispatch,
            createdAt: pendingResume.createdAt,
          },
        })
        .catch(() => null)

      clearPendingSelfIterationRestartResume()
      if (!pendingResume.autoDispatch) {
        await selfIteration.refresh().catch(() => null)
        return
      }

      const dispatched = await dispatchSelfIterationPrompt({
        objective: pendingResume.objective,
        eventTitle: 'Restart resume prompt dispatched',
        displayText: pendingResume.objective,
        buildPrompt: () => pendingResume.prompt,
        run: activeSelfRun,
      })

      if (dispatched) {
        const activeLoopPlan = readSelfIterationSupervisorLoopPlan()
        if (
          activeLoopPlan &&
          isSelfIterationSupervisorLoopActive(activeLoopPlan) &&
          activeLoopPlan.sessionId === pendingResume.sessionId &&
          activeLoopPlan.runId === pendingResume.runId
        ) {
          const resumedPlan = markSelfIterationSupervisorLoopDispatched(activeLoopPlan, {
            now: Date.now(),
            dispatchedRounds: Math.max(1, activeLoopPlan.dispatchedRounds),
            lastVerificationTraceId:
              latestVerification?.traceId ?? activeLoopPlan.lastVerificationTraceId,
          })
          commitSupervisorLoopPlan(resumedPlan)
        }
        await rendererIpc.selfIteration.updateSelfIterationRun({
            runId: activeSelfRun.id,
            status: 'running',
            phase: 'discover',
            currentStep: 'resumed after control app restart',
            continuationBrief: pendingResume.prompt,
          })
          .catch(() => null)
      }
      await selfIteration.refresh().catch(() => null)
    })()
  }, [
    activeSelfRun,
    commitSupervisorLoopPlan,
    consumedRestartResumeRef,
    currentSessionId,
    dispatchSelfIterationPrompt,
    isPreparingClosedLoop,
    isSendingSelfCommand,
    isStreaming,
    mergeDevConsole,
    selfIteration,
    selfIterationIsMutating,
  ])

  const handleStopSupervisorLoop = useMemoizedFn(async (): Promise<void> => {
    mergeDevConsole({
      isSupervisorLoopDispatching: false,
      isPreparingClosedLoop: false,
      isTargetChatSending: false,
      closedLoopPreparationKey: null,
    })
    stopStreaming()

    if (!currentSupervisorLoopPlan) {
      clearSelfIterationSupervisorLoopPlan()
      mergeDevConsole({ supervisorLoopPlan: null })
      await stopTargetAfterInterruption('supervisor-loop-stop-without-active-plan')
      return
    }

    await finishSupervisorLoop(
      currentSupervisorLoopPlan,
      'stopped',
      'User stopped the supervised self-iteration loop.'
    )
    await stopTargetAfterInterruption('supervisor-loop-stopped')
  })

  const handleAbortSelfRun = useMemoizedFn(async (): Promise<void> => {
    stopStreaming()
    clearSelfIterationSupervisorLoopPlan()
    mergeDevConsole({
      supervisorLoopPlan: null,
      isSupervisorLoopDispatching: false,
      isPreparingClosedLoop: false,
      isTargetChatSending: false,
      closedLoopPreparationKey: null,
    })
    await selfIteration
      .abortRun({
        reason: 'User interrupted this self-iteration run.',
        requestedBy: 'dev-console',
        stopTarget: true,
        forceTarget: true,
      })
      .catch(() => null)
    await selfIteration.refresh().catch(() => null)
  })

  return {
    handleStopSupervisorLoop,
    handleAbortSelfRun,
  }
}
