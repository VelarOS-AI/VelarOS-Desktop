import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@shared/error'
import type { MemoryFilterKind, MemoryListItem } from '@components/business/memory'
import { useDebounceFn, useLatest, useMonotonicAsyncRequest } from '@hooks/generic'

interface UseMemorySettingsDataOptions {
  onError: (message: string) => void
}

interface UseMemorySettingsDataReturn {
  memories: MemoryListItem[]
  selectedMemory: MemoryListItem | null
  selectedId: string | null
  query: string
  kindFilter: MemoryFilterKind
  includeArchived: boolean
  loading: boolean
  setQuery: (value: string) => void
  setKindFilter: (value: MemoryFilterKind) => void
  setIncludeArchived: (value: boolean) => void
  setSelectedId: (id: string | null) => void
  loadData: (preferredSelectedId?: string | null) => Promise<void>
  refresh: () => Promise<void>
}

export function useMemorySettingsData({
  onError,
}: UseMemorySettingsDataOptions): UseMemorySettingsDataReturn {
  const [memories, setMemories] = useState<MemoryListItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<MemoryFilterKind>('all')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [loading, setLoading] = useState(false)
  const mono = useMonotonicAsyncRequest()
  const onErrorLatest = useLatest(onError)

  const selectedMemory = memories.find((memory) => memory.id === selectedId) ?? null

  const applyLoadResult = useCallback((
    nextMemories: MemoryListItem[],
    preferredSelectedId?: string | null,
  ): void => {
    setMemories(nextMemories)
    setSelectedId((current) => {
      const nextSelectedId = preferredSelectedId ?? current
      if (nextSelectedId && nextMemories.some((memory) => memory.id === nextSelectedId)) {
        return nextSelectedId
      }

      return nextMemories[0]?.id ?? null
    })
  }, [])

  const loadData = useCallback(async (preferredSelectedId?: string | null): Promise<void> => {
    const generation = mono.start()
    setLoading(true)

    const filters = {
      kinds: kindFilter === 'all' ? undefined : [kindFilter],
      includeArchived,
      limit: 100,
    } satisfies Parameters<typeof window.api.listMemories>[0]

    try {
      const memoriesResult = query.trim().length
        ? await window.api.searchMemories(query.trim(), filters)
        : await window.api.listMemories(filters)

      if (!mono.isActive(generation)) {
        return
      }

      if (!memoriesResult.ok) {
        onErrorLatest.current(memoriesResult.error.message)
        return
      }

      applyLoadResult(
        memoriesResult.data.map((memory) => ({ ...memory })),
        preferredSelectedId,
      )
    } catch (loadError: unknown) {
      if (!mono.isActive(generation)) {
        return
      }

      onErrorLatest.current(AppError.from(loadError, 'IPC').message)
    } finally {
      mono.completeIfActive(generation, () => setLoading(false))
    }
  }, [
    applyLoadResult,
    includeArchived,
    kindFilter,
    mono.completeIfActive,
    mono.isActive,
    mono.start,
    query,
  ])

  const loadDataLatest = useLatest(loadData)
  const selectedIdLatest = useLatest(selectedId)

  const { run: debouncedLoadData, cancel: cancelDebouncedLoad } = useDebounceFn(
    () => void loadDataLatest.current(),
    {
      wait: 180,
    },
  )

  useEffect(() => {
    cancelDebouncedLoad()
    const queryTrimmed = query.trim().length > 0
    if (!queryTrimmed) {
      void loadDataLatest.current()
      return cancelDebouncedLoad
    }

    debouncedLoadData()
    return cancelDebouncedLoad
  }, [cancelDebouncedLoad, debouncedLoadData, includeArchived, kindFilter, query])

  const refresh = useCallback(async (): Promise<void> => {
    await loadDataLatest.current(selectedIdLatest.current)
  }, [])

  return {
    memories,
    selectedMemory,
    selectedId,
    query,
    kindFilter,
    includeArchived,
    loading,
    setQuery,
    setKindFilter,
    setIncludeArchived,
    setSelectedId,
    loadData,
    refresh,
  }
}
