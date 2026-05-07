import { useCallback, useEffect } from 'react'
import useSetState from 'ahooks/lib/useSetState'
import type { ChatPromptFeatureId } from '@shared/types'

interface ComposerDraftState {
  files: File[]
  input: string
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
}

interface ComposerQueuedDraftLike {
  files: File[]
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  enabledSkillIds: string[]
  isAwaitingInput: boolean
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
  setPromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  setSelectedSkillIds: (selectedSkillIds: string[]) => void
}

function uniqueValues<T>(values: T[]): T[] {
  return [...new Set(values)]
}

export function useChatComposerDraftState({
  enabledSkillIds,
  isAwaitingInput,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const [draft, setDraft] = useSetState<ComposerDraftState>({
    input: '',
    files: [],
    promptFeatures: [],
    selectedSkillIds: [],
  })

  const appendPrompt = useCallback(
    (prompt: string): void => {
      setDraft((previous) => ({
        input: previous.input.isBlank ? prompt : `${previous.input.trimEnd()}\n\n${prompt}`,
        files: [],
      }))
    },
    [setDraft]
  )
  const replaceWithPrompt = useCallback(
    (prompt: string): void => {
      setDraft({ input: prompt, files: [] })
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
        input: previous.input.isBlank
          ? item.value
          : [previous.input.trimEnd(), item.value.trim()].filter(Boolean).join('\n\n'),
        files: [...previous.files, ...item.files],
        promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
        selectedSkillIds: uniqueValues([...previous.selectedSkillIds, ...item.selectedSkillIds]),
      }))
    },
    [setDraft]
  )
  const setInput = useCallback((input: string): void => {
    setDraft({ input })
  }, [setDraft])
  const setFiles = useCallback((files: File[]): void => {
    setDraft({ files })
  }, [setDraft])
  const setPromptFeatures = useCallback((promptFeatures: ChatPromptFeatureId[]): void => {
    setDraft({ promptFeatures })
  }, [setDraft])
  const setSelectedSkillIds = useCallback((selectedSkillIds: string[]): void => {
    setDraft({ selectedSkillIds })
  }, [setDraft])

  useEffect(() => {
    const enabledIds = new Set(enabledSkillIds)
    const nextSelectedSkillIds = draft.selectedSkillIds.filter((id) => enabledIds.has(id))

    if (nextSelectedSkillIds.length !== draft.selectedSkillIds.length) {
      setDraft({ selectedSkillIds: nextSelectedSkillIds })
    }
  }, [draft.selectedSkillIds, enabledSkillIds, setDraft])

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
    setPromptFeatures,
    setSelectedSkillIds,
  }
}
