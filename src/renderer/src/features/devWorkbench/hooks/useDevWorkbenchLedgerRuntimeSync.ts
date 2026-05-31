import { type MutableRefObject,useEffect } from 'react'

import type {
  DevWorkbenchRunPhase,
  DevWorkbenchRunRecord,
  DevWorkbenchRunStatus,
  DevWorkbenchSnapshot,
} from '@shared/types'
import { rendererIpc } from '@/ipc'

import {
  buildDevWorkbenchContinuationBrief,
  isTerminalDevWorkbenchRun,
  type LedgerRuntimePhase,
  type LedgerRuntimeStatus,
  mapLedgerRuntimePhase,
  mapLedgerRuntimeStatus,
  type TraceEventLike,
} from './devWorkbenchLedger.pure'

interface UseDevWorkbenchLedgerRuntimeSyncOptions {
  activeRun: Nullable<DevWorkbenchRunRecord>
  runtimeStatus: LedgerRuntimeStatus
  runtimePhase: LedgerRuntimePhase
  trace: TraceEventLike[]
  recordedTraceIdsRef: MutableRefObject<Set<string>>
  statusSyncRef: MutableRefObject<Nullable<string>>
  updateRun: (input: {
    status?: DevWorkbenchRunStatus
    phase?: DevWorkbenchRunPhase
    currentStep?: string
    continuationBrief?: string
  }) => Promise<Nullable<DevWorkbenchRunRecord>>
  loadSnapshot: (runId?: string) => Promise<Nullable<DevWorkbenchSnapshot>>
}

/**
 * 将实时运行阶段和状态同步到已持久化的运行记录，
 * 并把新的追踪行追加到账本事件。
 */
export function useDevWorkbenchLedgerRuntimeSync({
  activeRun,
  runtimeStatus,
  runtimePhase,
  trace,
  recordedTraceIdsRef,
  statusSyncRef,
  updateRun,
  loadSnapshot,
}: UseDevWorkbenchLedgerRuntimeSyncOptions): void {
  useEffect(() => {
    if (!activeRun || isTerminalDevWorkbenchRun(activeRun)) {
      return
    }

    const nextStatus = mapLedgerRuntimeStatus(runtimeStatus)
    const nextPhase = mapLedgerRuntimePhase(runtimePhase)
    if (!nextStatus && !nextPhase) {
      return
    }

    const resolvedStatus = nextStatus ?? activeRun.status
    const resolvedPhase = nextPhase ?? activeRun.phase
    const syncKey = `${activeRun.id}:${resolvedStatus}:${resolvedPhase}:${runtimeStatus}`
    if (statusSyncRef.current === syncKey) {
      return
    }

    statusSyncRef.current = syncKey
    void updateRun({
      status: resolvedStatus,
      phase: resolvedPhase,
      currentStep: runtimeStatus === 'idle' ? activeRun.currentStep : runtimeStatus,
      continuationBrief: buildDevWorkbenchContinuationBrief(
        {
          ...activeRun,
          status: resolvedStatus,
          phase: resolvedPhase,
        },
        trace,
        activeRun.currentStep
      ),
    })
  }, [activeRun, runtimePhase, runtimeStatus, trace, updateRun])

  useEffect(() => {
    if (!activeRun || isTerminalDevWorkbenchRun(activeRun)) {
      return
    }

    const nextEvents = trace.filter(
      (event) =>
        event.timestamp >= activeRun.createdAt && !recordedTraceIdsRef.current.has(event.id)
    )
    if (nextEvents.isEmpty) {
      return
    }

    for (const event of nextEvents) {
      recordedTraceIdsRef.current.add(event.id)
    }

    void Promise.all(
      nextEvents.map((event) =>
        rendererIpc.devWorkbench.appendDevWorkbenchEvent({
          runId: activeRun.id,
          kind: 'trace',
          title: event.kind,
          summary: toNullable(event.summary ?? event.toolName ?? event.error),
          payload: {
            traceId: event.id,
            traceKind: event.kind,
            toolCallId: event.toolCallId,
            toolName: event.toolName,
            error: event.error,
            timestamp: event.timestamp,
          },
        })
      )
    ).then(() => {
      void loadSnapshot(activeRun.id)
    })
  }, [activeRun, loadSnapshot, trace])
}
