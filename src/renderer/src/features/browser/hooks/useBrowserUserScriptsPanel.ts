import { useCallback, useEffect, useMemo, useState } from 'react'

import { isPresent, optionalWhen, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserUserScriptOverview,
  BrowserUserScriptRecord,
} from '@velaros-ai/velaros/browser/contracts'

import { rendererIpc } from '@/ipc'

import {
  type BrowserUserScriptEditorDraft,
  type BrowserUserScriptsOverview,
  type BrowserUserScriptsPanelController,
  createImportedBrowserUserScriptDraft,
} from './browserUserScriptsPanelModel'

interface UseBrowserUserScriptsPanelOptions {
  sessionId: string
  currentUrl?: LooseOptional<string>
  enabled: boolean
}

function mapBrowserUserScriptRecord(
  script: BrowserUserScriptRecord,
  currentUrl: string,
  matchesCurrentUrl: boolean
): BrowserUserScriptsOverview['scripts'][number] {
  const lastRunOnCurrentPage = !!script.lastRun && script.lastRun.url === currentUrl

  return {
    id: script.id,
    name: script.name,
    description: toOptional(script.description),
    version: script.version,
    enabled: script.enabled,
    position: script.position,
    matches: script.match,
    excludeMatches: script.excludeMatch ?? [],
    runAt: script.runAt,
    world: script.world,
    origin: script.source === 'agent' ? 'agent' : script.source === 'user' ? 'user' : 'imported',
    updatedAt: script.updatedAt,
    injectionStatus: !lastRunOnCurrentPage
      ? 'idle'
      : script.lastRun?.status === 'success'
        ? 'injected'
        : script.lastRun?.status === 'error'
          ? 'error'
          : 'skipped',
    lastInjectedAt: optionalWhen(lastRunOnCurrentPage, script.lastRun?.finishedAt),
    lastError: optionalWhen(
      script.lastRun?.status === 'error' || script.lastRun?.status === 'unsupported',
      toOptional(script.lastRun?.error)
    ),
    matchesCurrentUrl,
  }
}

function mapBrowserUserScriptsOverview(
  overview: BrowserUserScriptOverview,
  currentUrlOverride?: LooseOptional<string>
): BrowserUserScriptsOverview {
  const currentUrl = currentUrlOverride?.trim() || overview.browserContext.url
  const matchedScriptIds = new Set(overview.matchedScriptIds)
  return {
    globalEnabled: overview.globalEnabled,
    currentUrl,
    scripts: overview.scripts.map((script) =>
      mapBrowserUserScriptRecord(script, currentUrl, matchedScriptIds.has(script.id))
    ),
  }
}

export function useBrowserUserScriptsPanel(
  options: UseBrowserUserScriptsPanelOptions
): BrowserUserScriptsPanelController {
  const [rawOverview, setRawOverview] = useState<Nullable<BrowserUserScriptOverview>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const [busyScriptId, setBusyScriptId] = useState<Nullable<string>>(null)

  const manage = useCallback(
    async (
      request: BrowserUserScriptManageRequest,
      busyId: Nullable<string> = null
    ): Promise<BrowserUserScriptMutationResult> => {
      setError(null)
      setBusyScriptId(busyId)
      try {
        const result = await rendererIpc.browser.manageBrowserUserScripts(
          options.sessionId,
          request
        )
        if (!result.ok) throw AppError.from(result.error)

        setRawOverview(result.data.overview)
        return result.data
      } catch (manageError) {
        setError(AppError.getMessage(manageError))
        throw manageError
      } finally {
        setBusyScriptId(null)
      }
    },
    [options.sessionId]
  )

  const refresh = useCallback(async (): Promise<void> => {
    if (!options.enabled) return

    setIsLoading(true)
    try {
      await manage({ action: 'list' })
    } finally {
      setIsLoading(false)
    }
  }, [manage, options.enabled])

  useEffect(() => {
    void refresh().catch(
      () =>
        undefined /* arch-guard:silent-catch-ok 面板初次加载尽力而为：失败显示空态，后续操作会重新拉取 */
    )
  }, [refresh])

  const overview = useMemo<BrowserUserScriptsOverview>(() => {
    if (!rawOverview)
      return {
        globalEnabled: true,
        currentUrl: toOptional(options.currentUrl),
        scripts: [],
      }

    return mapBrowserUserScriptsOverview(rawOverview, options.currentUrl)
  }, [options.currentUrl, rawOverview])

  const loadScriptDraft = useCallback(
    async (scriptId: string): Promise<BrowserUserScriptEditorDraft> => {
      const result = await manage({ action: 'read', id: scriptId }, scriptId)
      if (!result.script) throw new AppError('NOT_FOUND', '网页脚本已不存在。')

      return {
        id: result.script.id,
        name: result.script.name,
        description: result.script.description ?? '',
        version: result.script.version,
        enabled: result.script.enabled,
        origin:
          result.script.source === 'agent'
            ? 'agent'
            : result.script.source === 'user'
              ? 'user'
              : 'imported',
        matches: result.script.match,
        excludeMatches: result.script.excludeMatch ?? [],
        runAt: result.script.runAt,
        world: result.script.world,
        source: result.code ?? '',
      }
    },
    [manage]
  )

  const saveScript = useCallback(
    async (draft: BrowserUserScriptEditorDraft): Promise<string> => {
      if (!draft.id) {
        const created = await manage({
          action: 'create',
          script: {
            name: draft.name.trim(),
            code: draft.source,
            description: draft.description.trim() || null,
            version: draft.version,
            match: draft.matches,
            excludeMatch: draft.excludeMatches,
            runAt: draft.runAt,
            world: draft.world,
            enabled: draft.enabled,
            source: draft.origin === 'imported' ? 'user-import' : 'user',
          },
        })
        if (!created.script)
          throw new AppError('INVARIANT', 'Creating a user script returned no script record')
        return created.script.id
      }

      const currentEnabled = rawOverview?.scripts.find((script) => script.id === draft.id)?.enabled
      await manage(
        {
          action: 'update',
          id: draft.id,
          patch: {
            name: draft.name.trim(),
            code: draft.source,
            description: draft.description.trim() || null,
            version: draft.version,
            match: draft.matches,
            excludeMatch: draft.excludeMatches,
            runAt: draft.runAt,
            world: draft.world,
          },
        },
        draft.id
      )

      if (isPresent(currentEnabled) && currentEnabled !== draft.enabled) {
        await manage({ action: 'set_enabled', id: draft.id, enabled: draft.enabled }, draft.id)
      }
      return draft.id
    },
    [manage, rawOverview?.scripts]
  )

  return {
    overview,
    isLoading,
    error,
    busyScriptId,
    refresh,
    setGlobalEnabled: async (enabled) => {
      await manage({ action: 'set_global_enabled', enabled }, '__global__')
    },
    setScriptEnabled: async (scriptId, enabled) => {
      await manage({ action: 'set_enabled', id: scriptId, enabled }, scriptId)
    },
    moveScript: async (scriptId, direction) => {
      await manage({ action: 'move', id: scriptId, direction }, scriptId)
    },
    importFile: async (file) => {
      const draft = createImportedBrowserUserScriptDraft(
        file.name,
        await file.text(),
        overview.currentUrl
      )
      await saveScript(draft)
    },
    loadScriptDraft,
    saveScript,
    deleteScript: async (scriptId) => {
      await manage({ action: 'delete', id: scriptId }, scriptId)
    },
    runScriptNow: async (scriptId) => {
      await manage({ action: 'run_now', id: scriptId }, scriptId)
    },
  }
}
