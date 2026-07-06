import { useCallback, useEffect, useState } from 'react'

import { AppError } from '@velaros/core/error'

import type {
  MemoryArchiveVisibilityFilter,
  MemoryFilterKind,
  MemoryListItem,
} from '@components/business/memory'
import { useDebounceFn, useLatest, useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

interface UseMemorySettingsDataOptions {
  onError: (message: string) => void
  /** 文件夹作用域：只取该成员会话集产出 + 全局的记忆（记忆页按文件夹聚合）。 */
  folderSessionIds?: readonly string[]
}

function memoryFetchFilters(
  archiveVisibility: MemoryArchiveVisibilityFilter,
  limit: number
): Parameters<typeof rendererIpc.settings.listMemories>[0] {
  const base = { limit }
  switch (archiveVisibility) {
    case 'all': {
      return { ...base, includeArchived: true }
    }
    case 'archived': {
      return { ...base, archivedOnly: true }
    }
    default: {
      return base
    }
  }
}

export interface UseMemorySettingsDataReturn {
  memories: MemoryListItem[]
  selectedMemory: Nullable<MemoryListItem>
  selectedId: Nullable<string>
  query: string
  kindFilter: MemoryFilterKind
  archiveVisibility: MemoryArchiveVisibilityFilter
  loading: boolean
  setQuery: (value: string) => void
  setKindFilter: (value: MemoryFilterKind) => void
  setArchiveVisibility: (value: MemoryArchiveVisibilityFilter) => void
  setSelectedId: (id: Nullable<string>) => void
  loadData: (preferredSelectedId?: LooseOptional<string>) => Promise<void>
  refresh: () => Promise<void>
}

export function useMemorySettingsData({
  onError,
  folderSessionIds,
}: UseMemorySettingsDataOptions): UseMemorySettingsDataReturn {
  const [memories, setMemories] = useState<MemoryListItem[]>([])
  const [selectedId, setSelectedId] = useState<Nullable<string>>(null)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<MemoryFilterKind>('all')
  const [archiveVisibility, setArchiveVisibility] =
    useState<MemoryArchiveVisibilityFilter>('active')
  const [loading, setLoading] = useState(false)
  const mono = useMonotonicAsyncRequest()
  const onErrorLatest = useLatest(onError)
  // 稳定 key：文件夹成员集变化时触发重取，避免数组引用抖动导致的重复请求。
  const folderSessionKey = (folderSessionIds ?? []).join(',')

  const selectedMemory = toNullable(memories.find((memory) => memory.id === selectedId))

  const applyLoadResult = useCallback(
    (nextMemories: MemoryListItem[], preferredSelectedId?: LooseOptional<string>): void => {
      setMemories(nextMemories)
      setSelectedId((current) => {
        const nextSelectedId = preferredSelectedId ?? current
        if (nextSelectedId && nextMemories.some((memory) => memory.id === nextSelectedId)) return nextSelectedId

        return (toNullable(nextMemories[0]?.id))
      })
    },
    []
  )

  const loadData = useCallback(
    async (preferredSelectedId?: LooseOptional<string>): Promise<void> => {
      const generation = mono.start()
      setLoading(true)

      const folderIds = folderSessionKey ? folderSessionKey.split(',') : []
      const filters = {
        ...memoryFetchFilters(archiveVisibility, 100),
        ...(folderIds.length > 0 ? { sourceSessionIds: folderIds } : {}),
      }

      try {
        const memoriesResult = !query.trim().isEmpty
          ? await rendererIpc.settings.searchMemories(query.trim(), filters)
          : await rendererIpc.settings.listMemories(filters)

        if (!mono.isActive(generation)) return

        if (!memoriesResult.ok) {
          onErrorLatest.current(memoriesResult.error.message)
          return
        }

        applyLoadResult(
          memoriesResult.data.map((memory) => ({ ...memory })),
          preferredSelectedId
        )
      } catch (loadError: any) {
        if (!mono.isActive(generation)) return

        onErrorLatest.current(AppError.from(loadError, 'IPC').message)
      } finally {
        mono.completeIfActive(generation, () => setLoading(false))
      }
    },
    [
      applyLoadResult,
      archiveVisibility,
      folderSessionKey,
      mono.completeIfActive,
      mono.isActive,
      mono.start,
      query,
    ]
  )

  const loadDataLatest = useLatest(loadData)
  const selectedIdLatest = useLatest(selectedId)

  const { run: debouncedLoadData, cancel: cancelDebouncedLoad } = useDebounceFn(
    () => void loadDataLatest.current(),
    {
      wait: 180,
    }
  )

  useEffect(() => {
    cancelDebouncedLoad()
    const queryTrimmed = !query.trim().isEmpty
    if (!queryTrimmed) {
      void loadDataLatest.current()
      return cancelDebouncedLoad
    }

    debouncedLoadData()
    return cancelDebouncedLoad
  }, [archiveVisibility, cancelDebouncedLoad, debouncedLoadData, folderSessionKey, query])

  const refresh = useCallback(async (): Promise<void> => {
    await loadDataLatest.current(selectedIdLatest.current)
  }, [])

  return {
    memories,
    selectedMemory,
    selectedId,
    query,
    kindFilter,
    archiveVisibility,
    loading,
    setQuery,
    setKindFilter,
    setArchiveVisibility,
    setSelectedId,
    loadData,
    refresh,
  }
}
