import { type MutableRefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
  ChatPromptFeatureId,
  CodingOrchestratorMode,
} from '@shared/types'
import type { ChatInputSelectionRange } from '@components/chat/composer/chatInputTypes'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { DevWorkbenchTab } from '@/features/devWorkbench/models/devWorkbenchPageState.types'

export interface DevWorkbenchMutableRefs {
  recordedVerificationTraceIdsRef: MutableRefObject<Set<string>>
}

export interface DevWorkbenchDraftState {
  input: string
  files: File[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selection: Nullable<ChatInputSelectionRange>
  selectedSkillIds: string[]
}

export interface DevWorkbenchLocalStateSnapshot {
  activeTab: DevWorkbenchTab
  draft: DevWorkbenchDraftState
  iterationWorkspaceRoot: Nullable<string>
  topBarControlsHost: Nullable<HTMLElement>
  maxStepsOverride: Nullable<number>
  backgroundConsoleOpen: boolean
  runLedgerOpen: boolean
}

type DevWorkbenchSharedLocalStateSnapshot = Omit<DevWorkbenchLocalStateSnapshot, 'draft'>

interface DevWorkbenchLocalStateStore {
  draftsBySession: Record<string, DevWorkbenchDraftState>
  shared: DevWorkbenchSharedLocalStateSnapshot
}

type DevWorkbenchLocalStatePatch = Partial<DevWorkbenchLocalStateSnapshot>

type DevWorkbenchLocalStateSetter = (
  patch:
    | DevWorkbenchLocalStatePatch
    | ((previousState: DevWorkbenchLocalStateSnapshot) => DevWorkbenchLocalStatePatch)
) => void

function createDevWorkbenchInitialDraftState(): DevWorkbenchDraftState {
  return {
    input: '',
    files: [],
    orchestratorMode: 'off',
    promptFeatures: [],
    selection: null,
    selectedSkillIds: [],
  }
}

function normalizeDevWorkbenchDraftSelection(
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

function normalizeDevWorkbenchDraftState(draft: DevWorkbenchDraftState): DevWorkbenchDraftState {
  const input = clampChatComposerInput(draft.input).value

  return {
    ...draft,
    input,
    selection: normalizeDevWorkbenchDraftSelection(draft.selection, input.length),
  }
}

export function createDevWorkbenchInitialLocalState(
  _sessionId: string
): DevWorkbenchLocalStateSnapshot {
  return {
    activeTab: 'observer',
    draft: createDevWorkbenchInitialDraftState(),
    iterationWorkspaceRoot: null,
    topBarControlsHost: null,
    maxStepsOverride: null,
    backgroundConsoleOpen: false,
    runLedgerOpen: false,
  }
}

function createDevWorkbenchInitialSharedState(sessionId: string): DevWorkbenchSharedLocalStateSnapshot {
  const { draft: _draft, ...shared } = createDevWorkbenchInitialLocalState(sessionId)
  return shared
}

/** 页面本地开发控制台界面状态和副作用账本，集中在一个状态对象中管理。 */
export function useDevWorkbenchLocalState(
  sessionId: string
): readonly [DevWorkbenchLocalStateSnapshot, DevWorkbenchLocalStateSetter, DevWorkbenchMutableRefs] {
  const [store, setStore] = useState<DevWorkbenchLocalStateStore>(() => ({
    draftsBySession: {},
    shared: createDevWorkbenchInitialSharedState(sessionId),
  }))

  const draft = useMemo(
    () => store.draftsBySession[sessionId] ?? createDevWorkbenchInitialDraftState(),
    [sessionId, store.draftsBySession]
  )
  const state: DevWorkbenchLocalStateSnapshot = {
    ...store.shared,
    draft,
  }

  const setState = useCallback<DevWorkbenchLocalStateSetter>(
    (patch): void => {
      setStore((previousStore) => {
        const previousDraft =
          previousStore.draftsBySession[sessionId] ?? createDevWorkbenchInitialDraftState()
        const previousState = {
          ...previousStore.shared,
          draft: previousDraft,
        }
        const nextPatch = isFunction(patch) ? patch(previousState) : patch
        const { draft: nextDraft, ...sharedPatch } = nextPatch

        return {
          draftsBySession: nextDraft
            ? {
                ...previousStore.draftsBySession,
                [sessionId]: normalizeDevWorkbenchDraftState(nextDraft),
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

  const recordedVerificationTraceIdsRef = useRef<Set<string>>(new Set())

  const refs: DevWorkbenchMutableRefs = {
    recordedVerificationTraceIdsRef,
  }

  return [state, setState, refs] as const
}
