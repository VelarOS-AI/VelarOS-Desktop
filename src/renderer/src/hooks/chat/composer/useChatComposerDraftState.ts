import { useCallback, useEffect, useMemo, useState } from 'react'

import { DefaultRunProfileSelectionId } from '@velaros/core/constants/runProfiles'

import { resolveCanUseExperimentalFeatures } from './runProfileComposerDefaults'
import type {
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'
import type { ChatInputSelectionRange } from '@components/chat/composer/chatInputTypes'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'

interface ComposerDraftState {
  files: File[]
  browserControlMode: BrowserControlMode
  browserElementSelections: BrowserElementSelection[]
  input: string
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  goalMode: boolean
  pureChatMode: boolean
  webSearchEnabled: boolean
  workspaceSandboxEnabled: boolean
  selection: Nullable<ChatInputSelectionRange>
  selectedSkillIds: string[]
}

interface ComposerQueuedDraftLike {
  files: File[]
  browserControlMode: BrowserControlMode
  browserElementSelections?: BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  goalMode: boolean
  pureChatMode: boolean
  webSearchEnabled: boolean
  workspaceSandboxEnabled: boolean
  selectedSkillIds: string[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  defaultRunProfile: RunProfileSelectionId
  defaultGoalMode: boolean
  defaultPureChatMode: boolean
  defaultWebSearchEnabled: boolean
  defaultWorkspaceSandboxEnabled: boolean
  enabledSkillIds: string[]
  isAwaitingInput: boolean
  sessionId: string
}

export interface UseChatComposerDraftStateReturn {
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  appendPrompt: (prompt: string) => void
  clearMessageDraft: () => void
  clearBrowserElementSelections: () => void
  draft: ComposerDraftState
  enablePromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  mergeQueuedDraftToInput: (item: ComposerQueuedDraftLike) => void
  removeBrowserElementSelection: (id: string) => void
  replaceWithPrompt: (prompt: string) => void
  setFiles: (files: File[]) => void
  setBrowserControlMode: (mode: BrowserControlMode) => void
  setInput: (input: string) => void
  setOrchestratorMode: (mode: CodingOrchestratorMode) => void
  setPromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  setRunProfile: (profile: RunProfileSelectionId) => void
  setGoalMode: (enabled: boolean) => void
  setPureChatMode: (enabled: boolean) => void
  setWebSearchEnabled: (enabled: boolean) => void
  setWorkspaceSandboxEnabled: (enabled: boolean) => void
  setSelection: (selection: ChatInputSelectionRange) => void
  setSelectedSkillIds: (selectedSkillIds: string[]) => void
}

let composerDraftsBySessionCache: Record<string, ComposerDraftState> = {}
const BrowserElementSelectionLimit = 6

function uniqueValues<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function browserElementSelectionKey(selection: BrowserElementSelection): string {
  return [
    selection.url,
    selection.selector ?? '',
    selection.tagName,
    selection.text,
    selection.rect.x,
    selection.rect.y,
  ].join('|')
}

function normalizeBrowserElementSelections(
  selections: readonly BrowserElementSelection[] | undefined
): BrowserElementSelection[] {
  const latestByKey = new Map<string, BrowserElementSelection>()

  for (const selection of selections ?? []) {
    const key = browserElementSelectionKey(selection)
    latestByKey.delete(key)
    latestByKey.set(key, selection)
  }

  return [...latestByKey.values()].slice(-BrowserElementSelectionLimit)
}

function createPureChatExclusiveDraftPatch(): Pick<
  ComposerDraftState,
  'pureChatMode' | 'orchestratorMode' | 'goalMode' | 'promptFeatures' | 'selectedSkillIds' | 'webSearchEnabled'
> {
  return {
    pureChatMode: true,
    orchestratorMode: 'off',
    goalMode: false,
    promptFeatures: [],
    selectedSkillIds: [],
    webSearchEnabled: false,
  }
}

function createEmptyComposerDraftState(input: {
  runProfile?: RunProfileSelectionId
  goalMode?: boolean
  pureChatMode?: boolean
  webSearchEnabled?: boolean
  workspaceSandboxEnabled?: boolean
} = {}): ComposerDraftState {
  const pureChatMode = isTrue(input.pureChatMode)

  return {
    input: '',
    files: [],
    browserControlMode: 'code-first',
    browserElementSelections: [],
    orchestratorMode: 'off',
    promptFeatures: [],
    runProfile: input.runProfile ?? DefaultRunProfileSelectionId,
    goalMode: pureChatMode ? false : isTrue(input.goalMode),
    pureChatMode,
    webSearchEnabled: pureChatMode ? false : input.webSearchEnabled !== false,
    workspaceSandboxEnabled: isTrue(input.workspaceSandboxEnabled),
    selection: null,
    selectedSkillIds: [],
  }
}

function normalizeComposerDraftSelection(
  selection: Nullable<ChatInputSelectionRange>,
  inputLength: number
): Nullable<ChatInputSelectionRange> {
  if (!selection) return null

  return {
    start: Math.min(Math.max(selection.start, 0), inputLength),
    end: Math.min(Math.max(selection.end, 0), inputLength),
  }
}

function normalizeComposerDraftState(draft: ComposerDraftState): ComposerDraftState {
  const input = clampChatComposerInput(draft.input).value

  return {
    ...draft,
    input,
    browserElementSelections: normalizeBrowserElementSelections(draft.browserElementSelections),
    selection: normalizeComposerDraftSelection(draft.selection, input.length),
  }
}

export function useChatComposerDraftState({
  defaultRunProfile,
  defaultGoalMode,
  defaultPureChatMode,
  defaultWebSearchEnabled,
  defaultWorkspaceSandboxEnabled,
  enabledSkillIds,
  isAwaitingInput,
  sessionId,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, ComposerDraftState>>(
    () => composerDraftsBySessionCache
  )
  const draft = useMemo(
    () =>
      draftsBySession[sessionId] ??
      createEmptyComposerDraftState({
        runProfile: defaultRunProfile,
        goalMode: defaultGoalMode,
        pureChatMode: defaultPureChatMode,
        webSearchEnabled: defaultWebSearchEnabled,
        workspaceSandboxEnabled: defaultWorkspaceSandboxEnabled,
      }),
    [
      defaultGoalMode,
      defaultPureChatMode,
      defaultWebSearchEnabled,
      defaultRunProfile,
      defaultWorkspaceSandboxEnabled,
      draftsBySession,
      sessionId,
    ]
  )

  const setDraft = useCallback(
    (
      updater:
        | Partial<ComposerDraftState>
        | ((previous: ComposerDraftState) => Partial<ComposerDraftState>)
    ): void => {
      setDraftsBySession(() => {
        const previousDraft =
          composerDraftsBySessionCache[sessionId] ??
          createEmptyComposerDraftState({
            runProfile: defaultRunProfile,
            goalMode: defaultGoalMode,
            pureChatMode: defaultPureChatMode,
            workspaceSandboxEnabled: defaultWorkspaceSandboxEnabled,
          })
        const nextPatch = isFunction(updater) ? updater(previousDraft) : updater
        const nextDraft = normalizeComposerDraftState({
          ...previousDraft,
          ...nextPatch,
        })
        const nextDraftsBySession = {
          ...composerDraftsBySessionCache,
          [sessionId]: nextDraft,
        }

        composerDraftsBySessionCache = nextDraftsBySession
        return nextDraftsBySession
      })
    },
    [defaultGoalMode, defaultRunProfile, defaultWebSearchEnabled, defaultWorkspaceSandboxEnabled, sessionId]
  )

  const appendPrompt = useCallback(
    (prompt: string): void => {
      setDraft((previous) => {
        const input = clampChatComposerInput(
          previous.input.isBlank ? prompt : `${previous.input.trimEnd()}\n\n${prompt}`
        ).value

        return {
          input,
          files: [],
          selection: {
            start: input.length,
            end: input.length,
          },
        }
      })
    },
    [setDraft]
  )
  const addBrowserElementSelection = useCallback(
    (selection: BrowserElementSelection): void => {
      setDraft((previous) => ({
        browserElementSelections: normalizeBrowserElementSelections([
          ...previous.browserElementSelections,
          selection,
        ]),
      }))
    },
    [setDraft]
  )
  const removeBrowserElementSelection = useCallback(
    (id: string): void => {
      setDraft((previous) => ({
        browserElementSelections: previous.browserElementSelections.filter((item) => item.id !== id),
      }))
    },
    [setDraft]
  )
  const clearBrowserElementSelections = useCallback((): void => {
    setDraft({ browserElementSelections: [] })
  }, [setDraft])
  const replaceWithPrompt = useCallback(
    (prompt: string): void => {
      const input = clampChatComposerInput(prompt).value
      setDraft({
        input,
        files: [],
        browserElementSelections: [],
        selection: {
          start: input.length,
          end: input.length,
        },
      })
    },
    [setDraft]
  )
  const clearMessageDraft = useCallback((): void => {
    setDraft({
      input: '',
      files: [],
      browserElementSelections: [],
      selection: null,
    })
  }, [setDraft])
  const enablePromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft((previous) => ({
        promptFeatures: uniqueValues([...previous.promptFeatures, ...promptFeatures]),
        pureChatMode: false,
      }))
    },
    [setDraft]
  )
  const mergeQueuedDraftToInput = useCallback(
    (item: ComposerQueuedDraftLike): void => {
      setDraft((previous) => {
        const input = clampChatComposerInput(
          previous.input.isBlank
            ? item.value
            : [previous.input.trimEnd(), item.value.trim()].filter((value) => !!value).join('\n\n')
        ).value

        return {
          input,
          files: [...previous.files, ...item.files],
          browserControlMode: item.browserControlMode,
          browserElementSelections: normalizeBrowserElementSelections([
            ...previous.browserElementSelections,
            ...(item.browserElementSelections ?? []),
          ]),
          orchestratorMode: item.orchestratorMode === 'on' ? 'on' : previous.orchestratorMode,
          promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
          runProfile: item.runProfile,
          goalMode: previous.goalMode || item.goalMode,
          pureChatMode: previous.pureChatMode || item.pureChatMode,
          webSearchEnabled: previous.webSearchEnabled && item.webSearchEnabled,
          workspaceSandboxEnabled:
            previous.workspaceSandboxEnabled || item.workspaceSandboxEnabled,
          selection: {
            start: input.length,
            end: input.length,
          },
          selectedSkillIds: uniqueValues([...previous.selectedSkillIds, ...item.selectedSkillIds]),
        }
      })
    },
    [setDraft]
  )
  const setInput = useCallback(
    (input: string): void => {
      setDraft({ input: clampChatComposerInput(input).value })
    },
    [setDraft]
  )
  const setFiles = useCallback(
    (files: File[]): void => {
      setDraft({ files })
    },
    [setDraft]
  )
  const setBrowserControlMode = useCallback(
    (browserControlMode: BrowserControlMode): void => {
      setDraft({ browserControlMode })
    },
    [setDraft]
  )
  const setOrchestratorMode = useCallback(
    (orchestratorMode: CodingOrchestratorMode): void => {
      setDraft(
        orchestratorMode === 'on'
          ? { orchestratorMode, pureChatMode: false }
          : { orchestratorMode }
      )
    },
    [setDraft]
  )
  const setPromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft(
        promptFeatures.isEmpty
          ? { promptFeatures }
          : { promptFeatures, pureChatMode: false }
      )
    },
    [setDraft]
  )
  const setRunProfile = useCallback(
    (runProfile: RunProfileSelectionId): void => {
      setDraft({ runProfile })
    },
    [setDraft]
  )
  const setGoalMode = useCallback(
    (goalMode: boolean): void => {
      setDraft(goalMode ? { goalMode, pureChatMode: false } : { goalMode })
    },
    [setDraft]
  )
  const setPureChatMode = useCallback(
    (pureChatMode: boolean): void => {
      setDraft(pureChatMode ? createPureChatExclusiveDraftPatch() : { pureChatMode: false })
    },
    [setDraft]
  )
  const setWorkspaceSandboxEnabled = useCallback(
    (workspaceSandboxEnabled: boolean): void => {
      setDraft({ workspaceSandboxEnabled })
    },
    [setDraft]
  )
  const setWebSearchEnabled = useCallback(
    (webSearchEnabled: boolean): void => {
      setDraft(webSearchEnabled ? { webSearchEnabled, pureChatMode: false } : { webSearchEnabled })
    },
    [setDraft]
  )
  const setSelection = useCallback(
    (selection: ChatInputSelectionRange): void => {
      setDraft({ selection })
    },
    [setDraft]
  )
  const setSelectedSkillIds = useCallback(
    (selectedSkillIds: string[]): void => {
      setDraft(
        selectedSkillIds.isEmpty
          ? { selectedSkillIds }
          : { selectedSkillIds, pureChatMode: false }
      )
    },
    [setDraft]
  )
  useEffect(() => {
    const enabledIds = new Set(enabledSkillIds)
    const nextSelectedSkillIds = draft.selectedSkillIds.filter((id) => enabledIds.has(id))

    if (nextSelectedSkillIds.length !== draft.selectedSkillIds.length) {
      setDraft({ selectedSkillIds: nextSelectedSkillIds })
    }
  }, [draft.selectedSkillIds, enabledSkillIds, setDraft])

  const canUseExperimentalFeatures = useMemo(
    () => resolveCanUseExperimentalFeatures(draft.runProfile),
    [draft.runProfile]
  )

  useEffect(() => {
    if (canUseExperimentalFeatures || draft.orchestratorMode === 'off') return

    setDraft({ orchestratorMode: 'off' })
  }, [canUseExperimentalFeatures, draft.orchestratorMode, setDraft])

  useEffect(() => {
    if (canUseExperimentalFeatures || !draft.workspaceSandboxEnabled) return

    setDraft({ workspaceSandboxEnabled: false })
  }, [canUseExperimentalFeatures, draft.workspaceSandboxEnabled, setDraft])

  useEffect(() => {
    if (!isAwaitingInput || draft.files.isEmpty) return

    setDraft({ files: [] })
  }, [draft.files.length, isAwaitingInput, setDraft])

  return {
    addBrowserElementSelection,
    appendPrompt,
    clearMessageDraft,
    clearBrowserElementSelections,
    draft,
    enablePromptFeatures,
    mergeQueuedDraftToInput,
    replaceWithPrompt,
    removeBrowserElementSelection,
    setFiles,
    setBrowserControlMode,
    setInput,
    setOrchestratorMode,
    setPromptFeatures,
    setRunProfile,
    setGoalMode,
    setPureChatMode,
    setWebSearchEnabled,
    setWorkspaceSandboxEnabled,
    setSelection,
    setSelectedSkillIds,
  }
}
