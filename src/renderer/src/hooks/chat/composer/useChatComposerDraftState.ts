import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  ChatPromptFeatureId,
  ReasoningLevel,
  RunProfileSelectionId,
} from '@velaros/ipc/protocol'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import { isBlank, isEmpty, isFunction, isTrue } from '@velaros-ai/core'
import type { ChatInputSelectionRange } from '@velaros-ai/ui/conversation/composer'

import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

interface ComposerDraftState {
  files: File[]
  browserElementSelections: BrowserElementSelection[]
  input: string
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  /** 纯渲染偏好：不进入发送 payload，也不改变 thinkingDepth。 */
  showThinkingProcess: boolean
  promptFeatures: ChatPromptFeatureId[]
  /** 执行模式轴（与 promptFeatures 正交）：目标 / 计划各一格。 */
  goalMode: boolean
  planMode: boolean
  selection: Nullable<ChatInputSelectionRange>
  virtualPasteReferences: ChatVirtualPasteReference[]
}

interface ComposerQueuedDraftLike {
  files: File[]
  browserElementSelections?: BrowserElementSelection[]
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  planMode: boolean
  virtualPasteReferences?: ChatVirtualPasteReference[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  defaultGoalMode: boolean
  isAwaitingInput: boolean
  scopeId: string
}

interface UseChatComposerDraftStateReturn {
  scopeId: string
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
  setRunProfile: (profile: RunProfileSelectionId) => void
  setThinkingDepth: (depth: ReasoningLevel) => void
  setShowThinkingProcess: (visible: boolean) => void
  setPromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  setGoalMode: (enabled: boolean) => void
  setPlanMode: (enabled: boolean) => void
  setSelection: (selection: ChatInputSelectionRange) => void
  setVirtualPasteReferences: (references: ChatVirtualPasteReference[]) => void
}

let composerDraftsByScopeCache: Record<string, ComposerDraftState> = {}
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
  } = {}
): ComposerDraftState {
  return {
    input: '',
    files: [],
    browserElementSelections: [],
    runProfile: 'balanced',
    thinkingDepth: 'medium',
    showThinkingProcess: true,
    promptFeatures: [],
    goalMode: isTrue(input.goalMode),
    planMode: false,
    selection: null,
    virtualPasteReferences: [],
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
  defaultGoalMode,
  isAwaitingInput,
  scopeId,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const [draftsByScope, setDraftsByScope] = useState<Record<string, ComposerDraftState>>(
    () => composerDraftsByScopeCache
  )
  const draft = useMemo(() => {
    const baseDraft =
      draftsByScope[scopeId] ??
      createEmptyComposerDraftState({
        goalMode: defaultGoalMode,
      })

    return normalizeComposerDraftState(baseDraft)
  }, [defaultGoalMode, draftsByScope, scopeId])

  const setDraft = useCallback(
    (
      updater:
        | Partial<ComposerDraftState>
        | ((previous: ComposerDraftState) => Partial<ComposerDraftState>)
    ): void => {
      setDraftsByScope(() => {
        const previousDraftBase =
          composerDraftsByScopeCache[scopeId] ??
          createEmptyComposerDraftState({
            goalMode: defaultGoalMode,
          })
        const previousDraft = normalizeComposerDraftState(previousDraftBase)
        const nextPatch = isFunction(updater) ? updater(previousDraft) : updater

        const nextDraft = normalizeComposerDraftState({
          ...previousDraft,
          ...nextPatch,
        })
        const nextDraftsByScope = {
          ...composerDraftsByScopeCache,
          [scopeId]: nextDraft,
        }

        composerDraftsByScopeCache = nextDraftsByScope
        return nextDraftsByScope
      })
    },
    [defaultGoalMode, scopeId]
  )

  const appendPrompt = useCallback(
    (prompt: string): void => {
      setDraft((previous) => {
        const input = clampChatComposerInput(
          isBlank(previous.input) ? prompt : `${previous.input.trimEnd()}\n\n${prompt}`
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
          isBlank(previous.input)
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
          runProfile: item.runProfile,
          thinkingDepth: item.thinkingDepth,
          promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
          goalMode: previous.goalMode || item.goalMode,
          planMode: previous.planMode || item.planMode,
          selection: {
            start: input.length,
            end: input.length,
          },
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
  const setShowThinkingProcess = useCallback(
    (showThinkingProcess: boolean): void => {
      setDraft({ showThinkingProcess })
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
  const setPlanMode = useCallback(
    (planMode: boolean): void => {
      setDraft({ planMode })
    },
    [setDraft]
  )
  const setSelection = useCallback(
    (selection: ChatInputSelectionRange): void => {
      setDraft({ selection })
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
    if (!isAwaitingInput || isEmpty(draft.files)) return

    setDraft({ files: [] })
  }, [draft.files, isAwaitingInput, setDraft])

  return {
    scopeId,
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
    setRunProfile,
    setThinkingDepth,
    setShowThinkingProcess,
    setPromptFeatures,
    setGoalMode,
    setPlanMode,
    setSelection,
    setVirtualPasteReferences,
  }
}
