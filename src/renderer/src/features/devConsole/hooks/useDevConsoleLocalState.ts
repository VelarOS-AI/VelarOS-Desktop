import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  SystemWindowScreenshotResult,
  SystemWorkspaceGitSummary,
} from '@shared/types'
import type { ChatInputSelectionRange } from '@components/chat/composer/chatInputTypes'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { DevConsoleTab } from '@/features/devConsole/models/devConsolePageState.types'

export interface DevConsoleMutableRefs {
  recordedVerificationTraceIdsRef: MutableRefObject<Set<string>>
}

export interface DevConsoleDraftState {
  input: string
  files: File[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selection: Nullable<ChatInputSelectionRange>
  selectedSkillIds: string[]
}

export interface DevConsoleLocalStateSnapshot {
  activeTab: DevConsoleTab
  draft: DevConsoleDraftState
  iterationWorkspaceRoot: Nullable<string>
  topBarControlsHost: Nullable<HTMLElement>
  maxStepsOverride: Nullable<number>
  backgroundConsoleOpen: boolean
  supervisorLaneOpen: boolean
  isExternalTaskRepairDispatching: boolean
  targetOverlayStopPending: boolean
  screenshot: Nullable<SystemWindowScreenshotResult>
  domOutline: string
  inspectorError: Nullable<string>
  worktreeGitSummary: Nullable<SystemWorkspaceGitSummary>
}

type DevConsoleSharedLocalStateSnapshot = Omit<DevConsoleLocalStateSnapshot, 'draft'>

interface DevConsoleLocalStateStore {
  draftsBySession: Record<string, DevConsoleDraftState>
  shared: DevConsoleSharedLocalStateSnapshot
}

type DevConsoleLocalStatePatch = Partial<DevConsoleLocalStateSnapshot>

type DevConsoleLocalStateSetter = (
  patch:
    | DevConsoleLocalStatePatch
    | ((previousState: DevConsoleLocalStateSnapshot) => DevConsoleLocalStatePatch)
) => void

function createDevConsoleInitialDraftState(): DevConsoleDraftState {
  return {
    input: '',
    files: [],
    orchestratorMode: 'off',
    promptFeatures: [],
    selection: null,
    selectedSkillIds: [],
  }
}

function normalizeDevConsoleDraftSelection(
  selection: Nullable<ChatInputSelectionRange>,
  inputLength: number
): Nullable<ChatInputSelectionRange> {
  if (!selection) {
    return null
  }

  return {
    start: Math.min(Math.max(selection.start, 0), inputLength),
    end: Math.min(Math.max(selection.end, 0), inputLength),
  }
}

function normalizeDevConsoleDraftState(draft: DevConsoleDraftState): DevConsoleDraftState {
  const input = clampChatComposerInput(draft.input).value

  return {
    ...draft,
    input,
    selection: normalizeDevConsoleDraftSelection(draft.selection, input.length),
  }
}

export function createDevConsoleInitialLocalState(
  _sessionId: string
): DevConsoleLocalStateSnapshot {
  return {
    activeTab: 'observer',
    draft: createDevConsoleInitialDraftState(),
    iterationWorkspaceRoot: null,
    topBarControlsHost: null,
    maxStepsOverride: null,
    backgroundConsoleOpen: false,
    supervisorLaneOpen: false,
    isExternalTaskRepairDispatching: false,
    targetOverlayStopPending: false,
    screenshot: null,
    domOutline: '',
    inspectorError: null,
    worktreeGitSummary: null,
  }
}

function createDevConsoleInitialSharedState(sessionId: string): DevConsoleSharedLocalStateSnapshot {
  const { draft: _draft, ...shared } = createDevConsoleInitialLocalState(sessionId)
  return shared
}

/** Page-local Dev Console UI + side-effect bookkeeping in one ahooks-managed object. */
export function useDevConsoleLocalState(
  sessionId: string
): readonly [DevConsoleLocalStateSnapshot, DevConsoleLocalStateSetter, DevConsoleMutableRefs] {
  const [store, setStore] = useState<DevConsoleLocalStateStore>(() => ({
    draftsBySession: {},
    shared: createDevConsoleInitialSharedState(sessionId),
  }))

  const draft = useMemo(
    () => store.draftsBySession[sessionId] ?? createDevConsoleInitialDraftState(),
    [sessionId, store.draftsBySession]
  )
  const state = useMemo(
    () => ({
      ...store.shared,
      draft,
    }),
    [draft, store.shared]
  )

  const setState = useCallback<DevConsoleLocalStateSetter>(
    (patch): void => {
      setStore((previousStore) => {
        const previousDraft =
          previousStore.draftsBySession[sessionId] ?? createDevConsoleInitialDraftState()
        const previousState = {
          ...previousStore.shared,
          draft: previousDraft,
        }
        const nextPatch = typeof patch === 'function' ? patch(previousState) : patch
        const { draft: nextDraft, ...sharedPatch } = nextPatch

        return {
          draftsBySession: nextDraft
            ? {
                ...previousStore.draftsBySession,
                [sessionId]: normalizeDevConsoleDraftState(nextDraft),
              }
            : previousStore.draftsBySession,
          shared: {
            ...previousStore.shared,
            ...sharedPatch,
          },
        }
      })
    },
    [sessionId]
  )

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
