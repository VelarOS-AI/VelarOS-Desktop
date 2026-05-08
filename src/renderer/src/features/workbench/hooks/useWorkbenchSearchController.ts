import { useEffect, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { WorkbenchSearchEntriesResult } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'

interface UseWorkbenchSearchControllerOptions {
  activeProject: WorkbenchProject | null
}

export function useWorkbenchSearchController({
  activeProject,
}: UseWorkbenchSearchControllerOptions) {
  const { t } = useI18n()
  const message = useGlobalMessage()
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResult, setSearchResult] = useState<WorkbenchSearchEntriesResult | null>(null)
  const [isSearchingEntries, setIsSearchingEntries] = useState(false)
  const searchRequestIdRef = useRef(0)

  const normalizedSearchQuery = searchQuery.trim()
  const searchActive = normalizedSearchQuery.length >= 2

  useEffect(() => {
    const requestId = searchRequestIdRef.current + 1
    searchRequestIdRef.current = requestId

    if (!activeProject || normalizedSearchQuery.length < 2) {
      setSearchResult(null)
      setIsSearchingEntries(false)
      return
    }

    setIsSearchingEntries(true)
    const timeout = window.setTimeout(() => {
      void (async () => {
        try {
          const result = Result.unwrap(
            await window.api.searchWorkbenchEntries({
              projectRoot: activeProject.rootPath,
              query: normalizedSearchQuery,
              limit: 60,
              maxDepth: 8,
            })
          )
          if (searchRequestIdRef.current === requestId) {
            setSearchResult(result)
          }
        } catch (error) {
          const appError = AppError.from(error)
          if (searchRequestIdRef.current === requestId) {
            setSearchResult(null)
            message.error({
              title: t('workbench.searchFailed'),
              description: appError.message,
            })
          }
        } finally {
          if (searchRequestIdRef.current === requestId) {
            setIsSearchingEntries(false)
          }
        }
      })()
    }, 180)

    return () => window.clearTimeout(timeout)
  }, [activeProject?.rootPath, message, normalizedSearchQuery, t])

  function resetSearch(): void {
    searchRequestIdRef.current += 1
    setSearchQuery('')
    setSearchResult(null)
    setIsSearchingEntries(false)
  }

  return {
    searchQuery,
    normalizedSearchQuery,
    searchResult,
    searchActive,
    isSearchingEntries,
    setSearchQuery,
    resetSearch,
  }
}
