import { useCallback, useEffect, useMemo, useState } from 'react'

import type { ChatPromptFeatureId, CodingOrchestratorMode } from '@shared/types'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'

interface ComposerDraftState {
  files: File[]
  input: string
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
}

interface ComposerQueuedDraftLike {
  files: File[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  canUseOrchestrator: boolean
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
  setSelectedSkillIds: (selectedSkillIds: string[]) => void
}

function uniqueValues<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function createEmptyComposerDraftState(): ComposerDraftState {
  return {
    input: '',
    files: [],
    orchestratorMode: 'off',
    promptFeatures: [],
    selectedSkillIds: [],
  }
}

export function useChatComposerDraftState({
  canUseOrchestrator,
  enabledSkillIds,
  isAwaitingInput,
  sessionId,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, ComposerDraftState>>({})
  const draft = useMemo(
    () => draftsBySession[sessionId] ?? createEmptyComposerDraftState(),
    [draftsBySession, sessionId]
  )

  const setDraft = useCallback(
    (
      updater:
        | Partial<ComposerDraftState>
        | ((previous: ComposerDraftState) => Partial<ComposerDraftState>)
    ): void => {
      setDraftsBySession((previousDraftsBySession) => {
        const previousDraft = previousDraftsBySession[sessionId] ?? createEmptyComposerDraftState()
        const nextPatch = isFunction(updater) ? updater(previousDraft) : updater

        return {
          ...previousDraftsBySession,
          [sessionId]: {
            ...previousDraft,
            ...nextPatch,
          },
        }
      })
    },
    [sessionId]
  )

  const appendPrompt = useCallback(
    (prompt: string): void => {
      setDraft((previous) => ({
        input: clampChatComposerInput(
          previous.input.isBlank ? prompt : `${previous.input.trimEnd()}\n\n${prompt}`
        ).value,
        files: [],
      }))
    },
    [setDraft]
  )
  const replaceWithPrompt = useCallback(
    (prompt: string): void => {
      setDraft({ input: clampChatComposerInput(prompt).value, files: [] })
    },
    [setDraft]
  )
  const clearMessageDraft = useCallback((): void => {
    setDraft({
      input: '',
      files: [],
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
      setDraft((previous) => ({
        input: clampChatComposerInput(
          previous.input.isBlank
            ? item.value
            : [previous.input.trimEnd(), item.value.trim()].filter((value) => !!value).join('\n\n')
        ).value,
        files: [...previous.files, ...item.files],
        orchestratorMode: item.orchestratorMode === 'on' ? 'on' : previous.orchestratorMode,
        promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
        selectedSkillIds: uniqueValues([...previous.selectedSkillIds, ...item.selectedSkillIds]),
      }))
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
  const setSelectedSkillIds = useCallback(
    (selectedSkillIds: string[]): void => {
      setDraft({ selectedSkillIds })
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
    setSelectedSkillIds,
  }
}
