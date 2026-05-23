import { useCallback, useEffect, useMemo, useState } from 'react'

import { DefaultRunProfileSelectionId } from '@shared/constants/runProfiles'
import { DefaultToolSurfaceProfileId } from '@shared/constants/toolSurfaceProfiles'
import type {
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
  ToolSurfaceProfileId,
} from '@shared/types'
import type { ChatInputSelectionRange } from '@components/chat/composer/chatInputTypes'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'

interface ComposerDraftState {
  files: File[]
  input: string
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  selection: Nullable<ChatInputSelectionRange>
  selectedSkillIds: string[]
  toolSurfaceProfile: ToolSurfaceProfileId
}

interface ComposerQueuedDraftLike {
  files: File[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  selectedSkillIds: string[]
  toolSurfaceProfile: ToolSurfaceProfileId
  value: string
}

interface UseChatComposerDraftStateOptions {
  canUseOrchestrator: boolean
  defaultRunProfile: RunProfileSelectionId
  defaultToolSurfaceProfile: ToolSurfaceProfileId
  enabledSkillIds: string[]
  isAwaitingInput: boolean
  sessionId: string
}

interface UseChatComposerDraftStateReturn {
  appendPrompt: (prompt: string) => void
  clearMessageDraft: () => void
  draft: ComposerDraftState
  enablePromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  mergeQueuedDraftToInput: (item: ComposerQueuedDraftLike) => void
  replaceWithPrompt: (prompt: string) => void
  setFiles: (files: File[]) => void
  setInput: (input: string) => void
  setOrchestratorMode: (mode: CodingOrchestratorMode) => void
  setPromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  setRunProfile: (profile: RunProfileSelectionId) => void
  setSelection: (selection: ChatInputSelectionRange) => void
  setSelectedSkillIds: (selectedSkillIds: string[]) => void
  setToolSurfaceProfile: (profile: ToolSurfaceProfileId) => void
}

let composerDraftsBySessionCache: Record<string, ComposerDraftState> = {}

function uniqueValues<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function createEmptyComposerDraftState(input: {
  toolSurfaceProfile?: ToolSurfaceProfileId
  runProfile?: RunProfileSelectionId
} = {}): ComposerDraftState {
  return {
    input: '',
    files: [],
    orchestratorMode: 'off',
    promptFeatures: [],
    runProfile: input.runProfile ?? DefaultRunProfileSelectionId,
    selection: null,
    selectedSkillIds: [],
    toolSurfaceProfile: input.toolSurfaceProfile ?? DefaultToolSurfaceProfileId,
  }
}

function normalizeComposerDraftSelection(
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

function normalizeComposerDraftState(draft: ComposerDraftState): ComposerDraftState {
  const input = clampChatComposerInput(draft.input).value

  return {
    ...draft,
    input,
    selection: normalizeComposerDraftSelection(draft.selection, input.length),
  }
}

export function useChatComposerDraftState({
  canUseOrchestrator,
  defaultRunProfile,
  defaultToolSurfaceProfile,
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
        toolSurfaceProfile: defaultToolSurfaceProfile,
        runProfile: defaultRunProfile,
      }),
    [defaultRunProfile, defaultToolSurfaceProfile, draftsBySession, sessionId]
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
            toolSurfaceProfile: defaultToolSurfaceProfile,
            runProfile: defaultRunProfile,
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
    [defaultRunProfile, defaultToolSurfaceProfile, sessionId]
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
  const replaceWithPrompt = useCallback(
    (prompt: string): void => {
      const input = clampChatComposerInput(prompt).value
      setDraft({
        input,
        files: [],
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
          orchestratorMode: item.orchestratorMode === 'on' ? 'on' : previous.orchestratorMode,
          promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
          runProfile: item.runProfile,
          selection: {
            start: input.length,
            end: input.length,
          },
          selectedSkillIds: uniqueValues([...previous.selectedSkillIds, ...item.selectedSkillIds]),
          toolSurfaceProfile: item.toolSurfaceProfile,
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
  const setPromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft({ promptFeatures })
    },
    [setDraft]
  )
  const setRunProfile = useCallback(
    (runProfile: RunProfileSelectionId): void => {
      setDraft({ runProfile })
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
  const setToolSurfaceProfile = useCallback(
    (toolSurfaceProfile: ToolSurfaceProfileId): void => {
      setDraft({ toolSurfaceProfile })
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
    if (canUseOrchestrator || draft.orchestratorMode === 'off') {
      return
    }

    setDraft({ orchestratorMode: 'off' })
  }, [canUseOrchestrator, draft.orchestratorMode, setDraft])

  useEffect(() => {
    if (!isAwaitingInput || draft.files.isEmpty) {
      return
    }

    setDraft({ files: [] })
  }, [draft.files.length, isAwaitingInput, setDraft])

  return {
    appendPrompt,
    clearMessageDraft,
    draft,
    enablePromptFeatures,
    mergeQueuedDraftToInput,
    replaceWithPrompt,
    setFiles,
    setInput,
    setOrchestratorMode,
    setPromptFeatures,
    setRunProfile,
    setSelection,
    setSelectedSkillIds,
    setToolSurfaceProfile,
  }
}
