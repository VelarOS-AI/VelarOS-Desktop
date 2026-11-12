import { useCallback, useEffect, useMemo, useState } from 'react'
import type { BrowserWorkspaceArtifactsOverview } from '@velaros/ipc'
import type { ProjectReadFileResult } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { rendererIpc } from '@/ipc'

import {
  type BrowserWorkspaceArtifactGroups,
  groupBrowserWorkspaceArtifacts,
} from './browserWorkspaceArtifactsPanelModel'

interface UseBrowserWorkspaceArtifactsPanelOptions {
  sessionId: string
  enabled: boolean
}

interface UseBrowserWorkspaceArtifactsPanelResult {
  overview: Nullable<BrowserWorkspaceArtifactsOverview>
  isLoading: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
  loadFilePreview: (path: string) => Promise<Nullable<ProjectReadFileResult>>
  artifactsByKind: BrowserWorkspaceArtifactGroups
}

export function useBrowserWorkspaceArtifactsPanel(
  options: UseBrowserWorkspaceArtifactsPanelOptions
): UseBrowserWorkspaceArtifactsPanelResult {
  const [overview, setOverview] = useState<Nullable<BrowserWorkspaceArtifactsOverview>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (!options.enabled) return

    setIsLoading(true)
    setError(null)

    try {
      const result = await rendererIpc.browser.getBrowserWorkspaceArtifacts(options.sessionId, {
        limit: 120,
      })
      if (!result.ok) {
        setError(result.error.message)
        return
      }

      setOverview(result.data)
    } catch (loadError) {
      setError(AppError.getMessage(loadError))
    } finally {
      setIsLoading(false)
    }
  }, [options.enabled, options.sessionId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const artifactsByKind = useMemo(
    () => groupBrowserWorkspaceArtifacts(overview?.artifacts ?? []),
    [overview?.artifacts]
  )

  const loadFilePreview = useCallback(
    async (path: string): Promise<Nullable<ProjectReadFileResult>> => {
      try {
        const result = await rendererIpc.browser.readBrowserWorkspaceFile(options.sessionId, {
          path,
          maxChars: 500_000,
        })
        if (!result.ok) {
          setError(result.error.message)
          return null
        }

        setError(null)
        return result.data
      } catch (loadError) {
        setError(AppError.getMessage(loadError))
        return null
      }
    },
    [options.sessionId]
  )

  return {
    overview,
    isLoading,
    error,
    refresh,
    loadFilePreview,
    artifactsByKind,
  }
}
