import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  BrowserRecipeDryRunSummary,
  BrowserRecipeSkeletonPreview,
  BrowserWorkspaceArtifactsOverview,
} from '@velaros-ai/browser/core/contracts'
import { AppError } from '@velaros-ai/core/error'
import type { ProjectReadFileResult } from '@velaros-ai/project/contracts'

import {
  type BrowserWorkspaceArtifactGroups,
  groupBrowserWorkspaceArtifacts,
} from '@hooks/chat/browser/browserWorkspaceArtifactsPanelModel'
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
  loadFilePreview: (path: string) => Promise<Nullable<ProjectReadFileResult>>
  loadRecipePreview: (path: string) => Promise<Nullable<BrowserRecipeSkeletonPreview>>
  /** 干跑一份 recipe（IPC 直调执行器，不经模型）；失败时返回 null 并把原因写进 error。 */
  dryRunRecipe: (path: string) => Promise<Nullable<BrowserRecipeDryRunSummary>>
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

  const loadRecipePreview = useCallback(
    async (path: string): Promise<Nullable<BrowserRecipeSkeletonPreview>> => {
      const result = await rendererIpc.browser.getBrowserRecipeSkeletonPreview(
        options.sessionId,
        path
      )
      return result.ok ? result.data : null
    },
    [options.sessionId]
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

  const dryRunRecipe = useCallback(
    async (path: string): Promise<Nullable<BrowserRecipeDryRunSummary>> => {
      try {
        const result = await rendererIpc.browser.dryRunBrowserRecipe(options.sessionId, path)
        if (!result.ok) {
          setError(result.error.message)
          return null
        }

        setError(null)
        return result.data
      } catch (dryRunError) {
        setError(AppError.getMessage(dryRunError))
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
    loadRecipePreview,
    dryRunRecipe,
    artifactsByKind,
  }
}
