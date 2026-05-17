import { useEffect, useState } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { WorkbenchSearchEntriesResult } from '@shared/types'
import { useDebounceFn, useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import { rendererIpc } from '@/ipc'
interface UseWorkbenchSearchControllerOptions {
  activeProject: Nullable<WorkbenchProject>
}

export function useWorkbenchSearchController({
  activeProject,
}: UseWorkbenchSearchControllerOptions) {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResult, setSearchResult] = useState<Nullable<WorkbenchSearchEntriesResult>>(null)
  const [isSearchingEntries, setIsSearchingEntries] = useState(false)

  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const activeProjectRef = useLatest(activeProject)

  const normalizedSearchQuery = searchQuery.trim()

  const executeSearch = useMemoizedFn(() => {
    const project = activeProject
    const query = normalizedSearchQuery.trim()

    if (!project || query.length < 2) {
      setIsSearchingEntries(false)
      return
    }

    const generation = start()
    const owningProjectId = project.id

    void (async () => {
      try {
        const result = Result.unwrap(
          await rendererIpc.workbench.searchWorkbenchEntries({
            projectRoot: project.rootPath,
            query,
            limit: 60,
            maxDepth: 8,
          })
        )

        if (!isActive(generation) || activeProjectRef.current?.id !== owningProjectId) {
          return
        }

        setSearchResult(result)
      } catch (error) {
        const appError = AppError.from(error)
        if (!isActive(generation) || activeProjectRef.current?.id !== owningProjectId) {
          return
        }

        setSearchResult(null)
        messageLatest.current.error({
          title: tLatest.current('workbench.searchFailed'),
          description: appError.message,
        })
      } finally {
        completeIfActive(generation, () => setIsSearchingEntries(false))
      }
    })()
  })

  const { run: scheduleSearch, cancel } = useDebounceFn(executeSearch, { wait: 180 })

  useEffect(() => {
    cancel()
    abandonInFlightRequests()

    if (!activeProject || normalizedSearchQuery.length < 2) {
      setSearchResult(null)
      setIsSearchingEntries(false)
      return undefined
    }

    setIsSearchingEntries(true)
    scheduleSearch()

    return () => {
      cancel()
    }
  }, [abandonInFlightRequests, activeProject?.id, cancel, normalizedSearchQuery, scheduleSearch])

  function resetSearch(): void {
    abandonInFlightRequests()
    cancel()
    setSearchQuery('')
    setSearchResult(null)
    setIsSearchingEntries(false)
  }

  return {
    searchQuery,
    normalizedSearchQuery,
    searchResult,
    searchActive: normalizedSearchQuery.length >= 2,
    isSearchingEntries,
    setSearchQuery,
    resetSearch,
  }
}
