import { type MutableRefObject,useEffect, useRef } from 'react'

import type { SelfIterationTargetChatResult } from '@shared/types'
import type { SystemWindowScreenshotResult,SystemWorkspaceGitSummary } from '@shared/types'
import type { SetState } from '@hooks/ahooks'
import { useSetState } from '@hooks/generic'
import type { ClosedLoopPreparationMessageKey, DevConsoleTab, TargetChatTranscriptEntry } from '@/features/devConsole/models/devConsolePageState.types'
import {
  readSelfIterationHostRestartRequest,
  type SelfIterationHostRestartRequest,
} from '@/features/devConsole/selfIteration/selfIterationHostRestart'
import {
  readSelfIterationSupervisorLoopPlan,
  type SelfIterationSupervisorLoopPlan,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'

export interface DevConsoleMutableRefs {
  recordedVerificationTraceIdsRef: MutableRefObject<Set<string>>
  consumedRestartResumeRef: MutableRefObject<Nullable<string>>
  handledSupervisorLoopDecisionRef: MutableRefObject<Nullable<string>>
}

export interface DevConsoleLocalStateSnapshot {
  activeTab: DevConsoleTab
  draft: { input: string; files: File[] }
  targetCommand: string
  iterationWorkspaceRoot: Nullable<string>
  isSendingSelfCommand: boolean
  isPreparingClosedLoop: boolean
  isRestartingSelf: boolean
  hostRestartRequest: Nullable<SelfIterationHostRestartRequest>
  topBarControlsHost: Nullable<HTMLElement>
  isSupervisorLoopDispatching: boolean
  loopMaxRounds: number
  supervisorLoopTick: number
  supervisorLoopPlan: Nullable<SelfIterationSupervisorLoopPlan>
  closedLoopPreparationKey: Nullable<ClosedLoopPreparationMessageKey>
  backgroundConsoleOpen: boolean
  targetChatOpen: boolean
  targetChatFullscreen: boolean
  targetChatDraft: string
  targetChatResult: Nullable<SelfIterationTargetChatResult>
  targetChatTranscript: TargetChatTranscriptEntry[]
  isTargetChatSending: boolean
  targetOverlayStopPending: boolean
  screenshot: Nullable<SystemWindowScreenshotResult>
  domOutline: string
  inspectorError: Nullable<string>
  promotionMergeHandledForKey: Nullable<string>
  worktreeGitHasPendingChanges: Nullable<boolean>
  worktreeGitSummary: Nullable<SystemWorkspaceGitSummary>
}

export function createDevConsoleInitialLocalState(
  sessionId: string,
): DevConsoleLocalStateSnapshot {
  const hostRequest = readSelfIterationHostRestartRequest()

  return {
    activeTab: 'self-lab',
    draft: { input: '', files: [] },
    targetCommand: '',
    iterationWorkspaceRoot: null,
    isSendingSelfCommand: false,
    isPreparingClosedLoop: false,
    isRestartingSelf: false,
    hostRestartRequest: hostRequest?.sessionId === sessionId ? hostRequest : null,
    topBarControlsHost: null,
    isSupervisorLoopDispatching: false,
    loopMaxRounds: 1,
    supervisorLoopTick: 0,
    supervisorLoopPlan: readSelfIterationSupervisorLoopPlan(),
    closedLoopPreparationKey: null,
    backgroundConsoleOpen: false,
    targetChatOpen: false,
    targetChatFullscreen: false,
    targetChatDraft: '',
    targetChatResult: null,
    targetChatTranscript: [],
    isTargetChatSending: false,
    targetOverlayStopPending: false,
    screenshot: null,
    domOutline: '',
    inspectorError: null,
    promotionMergeHandledForKey: null,
    worktreeGitHasPendingChanges: null,
    worktreeGitSummary: null,
  }
}

/** Page-local Dev Console UI + side-effect bookkeeping in one ahooks-managed object. */
export function useDevConsoleLocalState(
  sessionId: string,
): readonly [DevConsoleLocalStateSnapshot, SetState<DevConsoleLocalStateSnapshot>, DevConsoleMutableRefs] {
  const [state, setState] = useSetState(() => createDevConsoleInitialLocalState(sessionId))

  useEffect(() => {
    const request = readSelfIterationHostRestartRequest()
    setState({ hostRestartRequest: request?.sessionId === sessionId ? request : null })
  }, [sessionId, setState])

  const recordedVerificationTraceIdsRef = useRef<Set<string>>(new Set())
  const consumedRestartResumeRef = useRef<string>(null)
  const handledSupervisorLoopDecisionRef = useRef<string>(null)

  const refs: DevConsoleMutableRefs = {
    recordedVerificationTraceIdsRef,
    consumedRestartResumeRef,
    handledSupervisorLoopDecisionRef,
  }

  return [state, setState, refs] as const
}
