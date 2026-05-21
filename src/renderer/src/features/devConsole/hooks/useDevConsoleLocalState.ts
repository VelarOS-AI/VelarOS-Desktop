import { type MutableRefObject, useEffect, useRef } from 'react'

import type {
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  SelfIterationTargetChatResult,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitSummary,
} from '@shared/types'
import type { SetState } from '@hooks/ahooks'
import { useSetState } from '@hooks/generic'
import type { DevConsoleTab, TargetChatTranscriptEntry } from '@/features/devConsole/models/devConsolePageState.types'

export interface DevConsoleMutableRefs {
  recordedVerificationTraceIdsRef: MutableRefObject<Set<string>>
}

export interface DevConsoleDraftState {
  input: string
  files: File[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
}

export interface DevConsoleLocalStateSnapshot {
  activeTab: DevConsoleTab
  draft: DevConsoleDraftState
  iterationWorkspaceRoot: Nullable<string>
  topBarControlsHost: Nullable<HTMLElement>
  maxStepsOverride: Nullable<number>
  backgroundConsoleOpen: boolean
  targetChatOpen: boolean
  supervisorLaneOpen: boolean
  targetChatFullscreen: boolean
  targetChatDraft: string
  targetChatResult: Nullable<SelfIterationTargetChatResult>
  targetChatTranscript: TargetChatTranscriptEntry[]
  isTargetChatSending: boolean
  isExternalTaskRepairDispatching: boolean
  targetOverlayStopPending: boolean
  screenshot: Nullable<SystemWindowScreenshotResult>
  domOutline: string
  inspectorError: Nullable<string>
  worktreeGitSummary: Nullable<SystemWorkspaceGitSummary>
}

export function createDevConsoleInitialLocalState(
  _sessionId: string,
): DevConsoleLocalStateSnapshot {
  return {
    activeTab: 'observer',
    draft: {
      input: '',
      files: [],
      orchestratorMode: 'off',
      promptFeatures: [],
      selectedSkillIds: [],
    },
    iterationWorkspaceRoot: null,
    topBarControlsHost: null,
    maxStepsOverride: null,
    backgroundConsoleOpen: false,
    targetChatOpen: false,
    supervisorLaneOpen: false,
    targetChatFullscreen: false,
    targetChatDraft: '',
    targetChatResult: null,
    targetChatTranscript: [],
    isTargetChatSending: false,
    isExternalTaskRepairDispatching: false,
    targetOverlayStopPending: false,
    screenshot: null,
    domOutline: '',
    inspectorError: null,
    worktreeGitSummary: null,
  }
}

/** Page-local Dev Console UI + side-effect bookkeeping in one ahooks-managed object. */
export function useDevConsoleLocalState(
  sessionId: string,
): readonly [DevConsoleLocalStateSnapshot, SetState<DevConsoleLocalStateSnapshot>, DevConsoleMutableRefs] {
  const [state, setState] = useSetState(() => createDevConsoleInitialLocalState(sessionId))

  useEffect(() => {
    setState({
      isExternalTaskRepairDispatching: false,
    })
  }, [sessionId, setState])

  const recordedVerificationTraceIdsRef = useRef<Set<string>>(new Set())

  const refs: DevConsoleMutableRefs = {
    recordedVerificationTraceIdsRef,
  }

  return [state, setState, refs] as const
}
