import { useCallback, useEffect, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import type { MemoryDiagnostics } from '@shared/types'
import type {
  MemoryFilterKind,
  MemoryListItem,
} from '@/components/settings/memory/MemorySettings.shared'

interface UseMemorySettingsDataOptions {
  onError: (message: string) => void
}

interface UseMemorySettingsDataReturn {
  diagnostics: MemoryDiagnostics | null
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
  const [diagnostics, setDiagnostics] = useState<MemoryDiagnostics | null>(null)
  const [memories, setMemories] = useState<MemoryListItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [kindFilter, setKindFilter] = useState<MemoryFilterKind>('all')
  const [includeArchived, setIncludeArchived] = useState(false)
  const [loading, setLoading] = useState(false)
  const loadRequestIdRef = useRef(0)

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

  const loadData = useCallback(async (
    preferredSelectedId?: string | null,
  ): Promise<void> => {
    const requestId = ++loadRequestIdRef.current
    setLoading(true)

    const filters = {
      kinds: kindFilter === 'all' ? undefined : [kindFilter],
      includeArchived,
      limit: 100,
    } satisfies Parameters<typeof window.api.listMemories>[0]

    try {
      const [memoriesResult, diagnosticsResult] = await Promise.all([
        query.trim().length
          ? window.api.searchMemories(query.trim(), filters)
          : window.api.listMemories(filters),
        window.api.getMemoryDiagnostics(),
      ])

      if (requestId !== loadRequestIdRef.current) {
        return
      }

      if (!memoriesResult.ok) {
        onError(memoriesResult.error.message)
        return
      }

      applyLoadResult(
        memoriesResult.data.map((memory) => ({ ...memory })),
        preferredSelectedId,
      )

      if (!diagnosticsResult.ok) {
        onError(diagnosticsResult.error.message)
        return
      }

      setDiagnostics(diagnosticsResult.data)
    } catch (loadError: unknown) {
      if (requestId !== loadRequestIdRef.current) {
        return
      }

      onError(AppError.from(loadError, 'IPC').message)
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setLoading(false)
      }
    }
  }, [applyLoadResult, includeArchived, kindFilter, onError, query])

  useEffect(() => {
    const timer = window.setTimeout(
      () => {
        void loadData()
      },
      query.trim().length ? 180 : 0,
    )

    return () => window.clearTimeout(timer)
  }, [includeArchived, kindFilter, loadData, query])

  const refresh = useCallback(async (): Promise<void> => {
    await loadData(selectedId)
  }, [loadData, selectedId])

  return {
    diagnostics,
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
