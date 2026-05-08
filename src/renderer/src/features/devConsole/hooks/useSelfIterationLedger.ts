import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Result } from '@shared/result'
import type {
  SelfIterationEventRecord,
  SelfIterationRunPhase,
  SelfIterationRunRecord,
  SelfIterationRunStatus,
  SelfIterationSnapshot,
} from '@shared/types'

type RuntimeStatus =
  | 'idle'
  | 'running'
  | 'completed'
  | 'aborted'
  | 'failed'
  | 'max-steps'
  | 'awaiting-confirmation'
  | 'awaiting-input'

type RuntimePhase =
  | 'understanding'
  | 'planning'
  | 'researching'
  | 'executing'
  | 'verifying'
  | 'synthesizing'
  | 'waiting-confirmation'
  | 'completed'
  | null

interface TraceEventLike {
  id: string
  kind: string
  timestamp: number
  summary?: string
  toolName?: string
  toolCallId?: string
  error?: string
}

interface SelfIterationLedgerInput {
  sessionId: string
  workspaceRoot: string | null
  runtimeStatus: RuntimeStatus
  runtimePhase: RuntimePhase
  trace: TraceEventLike[]
}

interface SelfIterationLedgerState {
  snapshot: SelfIterationSnapshot | null
  activeRun: SelfIterationRunRecord | null
  events: SelfIterationEventRecord[]
  isLoading: boolean
  isMutating: boolean
  error: string | null
  refresh: () => Promise<void>
  ensureRun: (objective: string) => Promise<SelfIterationRunRecord>
  appendEvent: (
    input: Omit<SelfIterationEventRecord, 'id' | 'createdAt' | 'runId'>
  ) => Promise<SelfIterationEventRecord | null>
  updateRun: (input: {
    status?: SelfIterationRunStatus
    phase?: SelfIterationRunPhase
    currentStep?: string
    continuationBrief?: string
  }) => Promise<SelfIterationRunRecord | null>
}

const TERMINAL_RUN_STATUSES = new Set<SelfIterationRunStatus>(['aborted', 'completed', 'failed'])

function isTerminalRun(run: SelfIterationRunRecord | null): boolean {
  return run ? TERMINAL_RUN_STATUSES.has(run.status) : false
}

function mapRuntimeStatus(status: RuntimeStatus): SelfIterationRunStatus | null {
  switch (status) {
    case 'running':
      return 'running'
    case 'awaiting-confirmation':
      return 'awaiting-confirmation'
    case 'awaiting-input':
    case 'max-steps':
      return 'paused'
    case 'aborted':
      return 'aborted'
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'idle':
      return null
  }
}

function mapRuntimePhase(phase: RuntimePhase): SelfIterationRunPhase | null {
  switch (phase) {
    case 'understanding':
    case 'researching':
      return 'discover'
    case 'planning':
      return 'plan'
    case 'executing':
      return 'mutate'
    case 'verifying':
      return 'verify'
    case 'synthesizing':
    case 'completed':
      return 'review'
    case 'waiting-confirmation':
      return 'paused'
    case null:
      return null
  }
}

function buildContinuationBrief(
  run: SelfIterationRunRecord,
  trace: TraceEventLike[],
  latestUserInstruction?: string
): string {
  const recentTrace = trace
    .slice(-8)
    .map((event) => `- ${event.kind}: ${event.summary ?? event.toolName ?? event.error ?? '-'}`)
    .join('\n')
  const normalizedLatestInstruction = latestUserInstruction?.trim()

  return [
    `Self-iteration run: ${run.id}`,
    `Workspace: ${run.workspaceRoot}`,
    `Objective: ${run.objective}`,
    normalizedLatestInstruction && normalizedLatestInstruction !== run.objective
      ? `Latest user instruction: ${normalizedLatestInstruction}`
      : null,
    `Status: ${run.status}`,
    `Phase: ${run.phase}`,
    `Current step: ${run.currentStep || '-'}`,
    recentTrace ? `Recent trace:\n${recentTrace}` : 'Recent trace: none',
    'Resume by checking the current diff, continuing the smallest useful next step, and running relevant verification before reporting completion.',
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

function collectRecordedTraceIds(events: SelfIterationEventRecord[]): Set<string> {
  return new Set(
    events
      .map((event) => (typeof event.payload.traceId === 'string' ? event.payload.traceId : null))
      .filter((traceId): traceId is string => !!traceId)
  )
}

export function useSelfIterationLedger({
  sessionId,
  workspaceRoot,
  runtimeStatus,
  runtimePhase,
  trace,
}: SelfIterationLedgerInput): SelfIterationLedgerState {
  const [snapshot, setSnapshot] = useState<SelfIterationSnapshot | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const recordedTraceIdsRef = useRef<Set<string>>(new Set())
  const statusSyncRef = useRef<string | null>(null)

  const activeRun = snapshot?.activeRun ?? null
  const events = snapshot?.events ?? []

  const loadSnapshot = useCallback(
    async (runId?: string): Promise<SelfIterationSnapshot | null> => {
      if (!workspaceRoot) {
        setSnapshot(null)
        return null
      }

      const nextSnapshot = Result.unwrap(
        await window.api.getSelfIterationSnapshot({
          sessionId,
          workspaceRoot,
          runId,
          eventLimit: 120,
          runLimit: 10,
        })
      )
      setSnapshot(nextSnapshot)
      recordedTraceIdsRef.current = collectRecordedTraceIds(nextSnapshot.events)
      return nextSnapshot
    },
    [sessionId, workspaceRoot]
  )

  const refresh = useCallback(async (): Promise<void> => {
    if (!workspaceRoot) {
      setSnapshot(null)
      return
    }

    try {
      setIsLoading(true)
      setError(null)
      await loadSnapshot(activeRun?.id)
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Failed to load ledger')
    } finally {
      setIsLoading(false)
    }
  }, [activeRun?.id, loadSnapshot, workspaceRoot])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const appendEvent = useCallback<SelfIterationLedgerState['appendEvent']>(
    async (input) => {
      if (!activeRun) {
        return null
      }

      const event = Result.unwrap(
        await window.api.appendSelfIterationEvent({
          runId: activeRun.id,
          kind: input.kind,
          title: input.title,
          summary: input.summary,
          payload: input.payload,
        })
      )

      setSnapshot((current) =>
        current
          ? {
              ...current,
              events: [event, ...current.events].slice(0, 120),
            }
          : current
      )
      return event
    },
    [activeRun]
  )

  const ensureRun = useCallback(
    async (objective: string): Promise<SelfIterationRunRecord> => {
      if (!workspaceRoot) {
        throw new Error('Development workspace is unavailable.')
      }

      try {
        setIsMutating(true)
        setError(null)
        const reusableRun = activeRun && !isTerminalRun(activeRun) ? activeRun : null
        const run =
          reusableRun ??
          Result.unwrap(
            await window.api.createSelfIterationRun({
              sessionId,
              workspaceRoot,
              objective,
            })
          )

        await window.api.updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'discover',
          currentStep: objective,
          continuationBrief: buildContinuationBrief(run, trace, objective),
        })
        await window.api.appendSelfIterationEvent({
          runId: run.id,
          kind: 'user-command',
          title: 'User command',
          summary: objective,
          payload: {
            objective,
          },
        })
        const nextSnapshot = await loadSnapshot(run.id)
        return nextSnapshot?.activeRun ?? run
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : 'Failed to create run')
        throw nextError
      } finally {
        setIsMutating(false)
      }
    },
    [activeRun, loadSnapshot, sessionId, trace, workspaceRoot]
  )

  const updateRun = useCallback<SelfIterationLedgerState['updateRun']>(
    async (input) => {
      if (!activeRun) {
        return null
      }

      const updated = Result.unwrap(
        await window.api.updateSelfIterationRun({
          runId: activeRun.id,
          ...input,
        })
      )

      setSnapshot((current) =>
        current
          ? {
              ...current,
              activeRun: updated,
              recentRuns: [updated, ...current.recentRuns.filter((run) => run.id !== updated.id)],
            }
          : current
      )
      return updated
    },
    [activeRun]
  )

  useEffect(() => {
    if (!activeRun || isTerminalRun(activeRun)) {
      return
    }

    const nextStatus = mapRuntimeStatus(runtimeStatus)
    const nextPhase = mapRuntimePhase(runtimePhase)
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
      continuationBrief: buildContinuationBrief(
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
    if (!activeRun || isTerminalRun(activeRun)) {
      return
    }

    const nextEvents = trace.filter(
      (event) =>
        event.timestamp >= activeRun.createdAt && !recordedTraceIdsRef.current.has(event.id)
    )
    if (!nextEvents.length) {
      return
    }

    for (const event of nextEvents) {
      recordedTraceIdsRef.current.add(event.id)
    }

    void Promise.all(
      nextEvents.map((event) =>
        window.api.appendSelfIterationEvent({
          runId: activeRun.id,
          kind: 'trace',
          title: event.kind,
          summary: event.summary ?? event.toolName ?? event.error ?? null,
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

  return useMemo(
    () => ({
      snapshot,
      activeRun,
      events,
      isLoading,
      isMutating,
      error,
      refresh,
      ensureRun,
      appendEvent,
      updateRun,
    }),
    [
      activeRun,
      appendEvent,
      ensureRun,
      error,
      events,
      isLoading,
      isMutating,
      refresh,
      snapshot,
      updateRun,
    ]
  )
}
