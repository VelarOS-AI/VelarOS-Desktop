import { useCallback, useEffect, useRef, useState } from 'react'

import { Result } from '@velaros/core/result'
import type { WorkbenchLocalHistoryEntry } from '@velaros/core/types'

import { rendererIpc } from '@/ipc'

export interface WorkbenchLocalHistoryState {
  entries: WorkbenchLocalHistoryEntry[]
  isLoadingList: boolean
  listError: Nullable<string>
  selectedId: Nullable<string>
  selectEntry: (id: Nullable<string>) => void
  content: Nullable<string>
  isLoadingContent: boolean
  contentError: Nullable<string>
}

/** 读取单个文件的工作台本地历史（快照列表）及所选快照的内容。 */
export function useWorkbenchLocalHistory({
  projectRoot,
  path,
  enabled,
}: {
  projectRoot: string
  path: Nullable<string>
  enabled: boolean
}): WorkbenchLocalHistoryState {
  const [entries, setEntries] = useState<WorkbenchLocalHistoryEntry[]>([])
  const [isLoadingList, setIsLoadingList] = useState(false)
  const [listError, setListError] = useState<Nullable<string>>(null)
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [content, setContent] = useState<Nullable<string>>(null)
  const [isLoadingContent, setIsLoadingContent] = useState(false)
  const [contentError, setContentError] = useState<Nullable<string>>(null)
  const listGenerationRef = useRef(0)
  const contentGenerationRef = useRef(0)

  useEffect(() => {
    if (!enabled || !path) {
      setEntries([])
      setSelectedId(null)
      setListError(null)
      return
    }

    const generation = ++listGenerationRef.current
    setIsLoadingList(true)
    setListError(null)

    void (async () => {
      try {
        const result = Result.unwrap(
          await rendererIpc.workbench.listWorkbenchLocalHistory({ projectRoot, path })
        )
        if (generation !== listGenerationRef.current) return

        setEntries(result.entries)
        setSelectedId(result.entries[0]?.id ?? null)
      } catch (error) {
        if (generation !== listGenerationRef.current) return

        setEntries([])
        setSelectedId(null)
        setListError(AppError.getMessage(error))
      } finally {
        if (generation === listGenerationRef.current) setIsLoadingList(false)
      }
    })()
  }, [enabled, path, projectRoot])

  useEffect(() => {
    if (!enabled || !path || !selectedId) {
      setContent(null)
      setContentError(null)
      return
    }

    const generation = ++contentGenerationRef.current
    setIsLoadingContent(true)
    setContentError(null)

    void (async () => {
      try {
        const result = Result.unwrap(
          await rendererIpc.workbench.readWorkbenchLocalHistorySnapshot({
            projectRoot,
            path,
            id: selectedId,
          })
        )
        if (generation !== contentGenerationRef.current) return

        setContent(result.content)
      } catch (error) {
        if (generation !== contentGenerationRef.current) return

        setContent(null)
        setContentError(AppError.getMessage(error))
      } finally {
        if (generation === contentGenerationRef.current) setIsLoadingContent(false)
      }
    })()
  }, [enabled, path, projectRoot, selectedId])

  const selectEntry = useCallback((id: Nullable<string>): void => {
    setSelectedId(id)
  }, [])

  return {
    entries,
    isLoadingList,
    listError,
    selectedId,
    selectEntry,
    content,
    isLoadingContent,
    contentError,
  }
}
