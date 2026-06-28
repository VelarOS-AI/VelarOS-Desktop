import { useCallback, useEffect, useMemo, useState } from 'react'

import type {
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'
import type { ReasoningLevel } from '@velaros/core/types/team'

import type { ChatInputSelectionRange } from '@components/chat/composer/chatInputTypes'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

interface ComposerDraftState {
  files: File[]
  browserElementSelections: BrowserElementSelection[]
  input: string
  orchestratorMode: CodingOrchestratorMode
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  selection: Nullable<ChatInputSelectionRange>
  selectedSkillIds: string[]
  virtualPasteReferences: ChatVirtualPasteReference[]
}

interface ComposerQueuedDraftLike {
  files: File[]
  browserElementSelections?: BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  selectedSkillIds: string[]
  virtualPasteReferences?: ChatVirtualPasteReference[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  defaultGoalMode: boolean
  enabledSkillIds: string[]
  isAwaitingInput: boolean
  orchestratorScopeKey?: LooseOptional<string>
  scopeId: string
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
  setInput: (input: string) => void
  setOrchestratorMode: (mode: CodingOrchestratorMode) => void
  setRunProfile: (profile: RunProfileSelectionId) => void
  setThinkingDepth: (depth: ReasoningLevel) => void
  setPromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  setGoalMode: (enabled: boolean) => void
  setSelection: (selection: ChatInputSelectionRange) => void
  setSelectedSkillIds: (selectedSkillIds: string[]) => void
  setVirtualPasteReferences: (references: ChatVirtualPasteReference[]) => void
}

let composerDraftsByScopeCache: Record<string, ComposerDraftState> = {}
let composerOrchestratorModesByScopeCache: Record<string, CodingOrchestratorMode> = {}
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

function createEmptyComposerDraftState(
  input: {
    goalMode?: boolean
    orchestratorMode?: CodingOrchestratorMode
  } = {}
): ComposerDraftState {
  return {
    input: '',
    files: [],
    browserElementSelections: [],
    orchestratorMode: input.orchestratorMode ?? 'off',
    runProfile: 'balanced',
    thinkingDepth: 'medium',
    promptFeatures: [],
    goalMode: isTrue(input.goalMode),
    selection: null,
    selectedSkillIds: [],
    virtualPasteReferences: [],
  }
}

function readScopedOrchestratorMode(
  orchestratorScopeKey: LooseOptional<string>
): CodingOrchestratorMode {
  if (!orchestratorScopeKey) return 'off'

  return composerOrchestratorModesByScopeCache[orchestratorScopeKey] ?? 'off'
}

function writeScopedOrchestratorMode(
  orchestratorScopeKey: LooseOptional<string>,
  mode: CodingOrchestratorMode
): void {
  if (!orchestratorScopeKey) return

  composerOrchestratorModesByScopeCache = {
    ...composerOrchestratorModesByScopeCache,
    [orchestratorScopeKey]: mode,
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
    virtualPasteReferences: draft.virtualPasteReferences ?? [],
    selection: normalizeComposerDraftSelection(draft.selection, input.length),
  }
}

export function useChatComposerDraftState({
  defaultGoalMode,
  enabledSkillIds,
  isAwaitingInput,
  orchestratorScopeKey = null,
  scopeId,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const [draftsByScope, setDraftsByScope] = useState<Record<string, ComposerDraftState>>(
    () => composerDraftsByScopeCache
  )
  const draft = useMemo(() => {
    const orchestratorMode = readScopedOrchestratorMode(orchestratorScopeKey)
    const baseDraft =
      draftsByScope[scopeId] ??
      createEmptyComposerDraftState({
        goalMode: defaultGoalMode,
        orchestratorMode,
      })

    return normalizeComposerDraftState({
      ...baseDraft,
      orchestratorMode,
    })
  }, [defaultGoalMode, draftsByScope, orchestratorScopeKey, scopeId])

  const setDraft = useCallback(
    (
      updater:
        | Partial<ComposerDraftState>
        | ((previous: ComposerDraftState) => Partial<ComposerDraftState>)
    ): void => {
      setDraftsByScope(() => {
        const scopedOrchestratorMode = readScopedOrchestratorMode(orchestratorScopeKey)
        const previousDraftBase =
          composerDraftsByScopeCache[scopeId] ??
          createEmptyComposerDraftState({
            goalMode: defaultGoalMode,
            orchestratorMode: scopedOrchestratorMode,
          })
        const previousDraft = normalizeComposerDraftState({
          ...previousDraftBase,
          orchestratorMode: scopedOrchestratorMode,
        })
        const nextPatch = isFunction(updater) ? updater(previousDraft) : updater
        if ('orchestratorMode' in nextPatch) {
          writeScopedOrchestratorMode(orchestratorScopeKey, nextPatch.orchestratorMode ?? 'off')
        }

        const nextDraft = normalizeComposerDraftState({
          ...previousDraft,
          ...nextPatch,
          orchestratorMode: readScopedOrchestratorMode(orchestratorScopeKey),
        })
        const nextDraftsByScope = {
          ...composerDraftsByScopeCache,
          [scopeId]: nextDraft,
        }

        composerDraftsByScopeCache = nextDraftsByScope
        return nextDraftsByScope
      })
    },
    [defaultGoalMode, orchestratorScopeKey, scopeId]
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
        browserElementSelections: previous.browserElementSelections.filter(
          (item) => item.id !== id
        ),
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
        virtualPasteReferences: [],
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
      virtualPasteReferences: [],
      selection: null,
    })
  }, [setDraft])
  const enablePromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft((previous) => ({
        promptFeatures: uniqueValues([...previous.promptFeatures, ...promptFeatures]),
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
          browserElementSelections: normalizeBrowserElementSelections([
            ...previous.browserElementSelections,
            ...(item.browserElementSelections ?? []),
          ]),
          virtualPasteReferences: [
            ...previous.virtualPasteReferences,
            ...(item.virtualPasteReferences ?? []),
          ],
          orchestratorMode: item.orchestratorMode === 'on' ? 'on' : previous.orchestratorMode,
          runProfile: item.runProfile,
          thinkingDepth: item.thinkingDepth,
          promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
          goalMode: previous.goalMode || item.goalMode,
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
  const setOrchestratorMode = useCallback(
    (orchestratorMode: CodingOrchestratorMode): void => {
      setDraft({ orchestratorMode })
    },
    [setDraft]
  )
  const setRunProfile = useCallback(
    (runProfile: RunProfileSelectionId): void => {
      setDraft({ runProfile })
    },
    [setDraft]
  )
  const setThinkingDepth = useCallback(
    (thinkingDepth: ReasoningLevel): void => {
      setDraft({ thinkingDepth })
    },
    [setDraft]
  )
  const setPromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft({ promptFeatures })
    },
    [setDraft]
  )
  const setGoalMode = useCallback(
    (goalMode: boolean): void => {
      setDraft({ goalMode })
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
      setDraft({ selectedSkillIds })
    },
    [setDraft]
  )
  const setVirtualPasteReferences = useCallback(
    (virtualPasteReferences: ChatVirtualPasteReference[]): void => {
      setDraft({ virtualPasteReferences })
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
    setInput,
    setOrchestratorMode,
    setRunProfile,
    setThinkingDepth,
    setPromptFeatures,
    setGoalMode,
    setSelection,
    setSelectedSkillIds,
    setVirtualPasteReferences,
  }
}
