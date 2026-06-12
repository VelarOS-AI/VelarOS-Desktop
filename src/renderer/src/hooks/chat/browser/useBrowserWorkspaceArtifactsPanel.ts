import { useCallback, useEffect, useMemo, useState } from 'react'

import type {
  BrowserRecipeSkeletonPreview,
  BrowserWorkspaceArtifactKind,
  BrowserWorkspaceArtifactListItem,
  BrowserWorkspaceArtifactsOverview,
} from '@velaros/core/types'

import { rendererIpc } from '@/ipc'

interface UseBrowserWorkspaceArtifactsPanelOptions {
  sessionId: string
  enabled: boolean
}

interface UseBrowserWorkspaceArtifactsPanelResult {
  overview: Nullable<BrowserWorkspaceArtifactsOverview>
  isLoading: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
  loadRecipePreview: (path: string) => Promise<Nullable<BrowserRecipeSkeletonPreview>>
  artifactsByKind: Record<BrowserWorkspaceArtifactKind, BrowserWorkspaceArtifactListItem[]>
}

const ArtifactKinds: BrowserWorkspaceArtifactKind[] = ['recipe', 'run', 'page', 'extract']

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
      setError(loadError instanceof Error ? loadError.message : String(loadError))
    } finally {
      setIsLoading(false)
    }
  }, [options.enabled, options.sessionId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const artifactsByKind = useMemo(() => {
    const grouped = Object.fromEntries(
      ArtifactKinds.map((kind) => [kind, [] as BrowserWorkspaceArtifactListItem[]])
    ) as Record<BrowserWorkspaceArtifactKind, BrowserWorkspaceArtifactListItem[]>

    for (const artifact of overview?.artifacts ?? []) {
      grouped[artifact.kind]?.push(artifact)
    }

    return grouped
  }, [overview?.artifacts])

  const loadRecipePreview = useCallback(
    async (path: string): Promise<Nullable<BrowserRecipeSkeletonPreview>> => {
      const result = await rendererIpc.browser.getBrowserRecipeSkeletonPreview(options.sessionId, path)
      return result.ok ? result.data : null
    },
    [options.sessionId]
  )

  return {
    overview,
    isLoading,
    error,
    refresh,
    loadRecipePreview,
    artifactsByKind,
  }
}
