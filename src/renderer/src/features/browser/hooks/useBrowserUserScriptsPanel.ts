import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import type {
  BrowserUserScriptManageRequest,
  BrowserUserScriptMutationResult,
  BrowserUserScriptOverview,
  BrowserUserScriptRecord,
} from '@velaros-ai/capabilities/browser/contracts'
import { Log, optionalWhen, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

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
}

interface OverviewScope {
  sessionId: string
  currentUrl: string
}

interface OverviewState {
  scope: OverviewScope
  outcome:
    | { status: 'loading' }
    | { status: 'ready'; overview: BrowserUserScriptOverview }
    | { status: 'error'; error: string }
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
    lastError: optionalWhen(
      script.lastRun?.status === 'error' || script.lastRun?.status === 'unsupported',
      toOptional(script.lastRun?.error)
    ),
    matchesCurrentUrl,
  }
}

function mapBrowserUserScriptsOverview(
  overview: BrowserUserScriptOverview
): BrowserUserScriptsOverview {
  const currentUrl = overview.browserContext.url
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
  const currentUrl = options.currentUrl?.trim() ?? ''
  const scope = useMemo<OverviewScope>(
    () => ({ sessionId: options.sessionId, currentUrl }),
    [currentUrl, options.sessionId]
  )
  const currentScope = useRef<Nullable<OverviewScope>>(null)
  const overviewRead = useRef<Nullable<symbol>>(null)
  const [snapshot, setSnapshot] = useState<OverviewState>(() => ({
    scope,
    outcome: { status: 'loading' },
  }))
  const [busy, setBusy] = useState<Nullable<{ request: symbol; scriptId: string }>>(null)

  const refresh = useCallback(async (): Promise<void> => {
    if (currentScope.current !== scope) return
    const request = Symbol('overview')
    overviewRead.current = request
    setSnapshot({ scope, outcome: { status: 'loading' } })
    try {
      const result = Result.unwrap(
        await rendererIpc.browser.manageBrowserUserScripts(scope.sessionId, { action: 'list' })
      )
      if (currentScope.current === scope && overviewRead.current === request)
        setSnapshot({ scope, outcome: { status: 'ready', overview: result.overview } })
    } catch (error) {
      Log.tag('BrowserUserScripts').caught('Failed to load browser user scripts', error)
      if (currentScope.current === scope && overviewRead.current === request)
        setSnapshot({ scope, outcome: { status: 'error', error: AppError.getMessage(error) } })
    }
  }, [scope])
  const refreshCurrent = useRef<Nullable<() => Promise<void>>>(null)
  useLayoutEffect(() => {
    currentScope.current = scope
    refreshCurrent.current = refresh
    return () => {
      if (currentScope.current !== scope) return
      currentScope.current = null
      refreshCurrent.current = null
      overviewRead.current = null
    }
  }, [refresh, scope])

  const manage = useCallback(
    async (
      request: BrowserUserScriptManageRequest,
      busyId: Nullable<string> = null
    ): Promise<BrowserUserScriptMutationResult> => {
      if (request.action === 'read' && currentScope.current !== scope)
        throw new AppError('EXECUTION_ABORTED', 'The user script read scope is no longer active')
      const requestId = Symbol(request.action)
      if (busyId && currentScope.current) setBusy({ request: requestId, scriptId: busyId })
      try {
        const result = Result.unwrap(
          await rendererIpc.browser.manageBrowserUserScripts(scope.sessionId, request)
        )
        if (currentScope.current && request.action !== 'read') {
          if (currentScope.current === scope) {
            overviewRead.current = null
            setSnapshot({ scope, outcome: { status: 'ready', overview: result.overview } })
          } else {
            // 写入已经成功；当前页要重新向 Main 读取匹配，不能贴旧页面的 matchedScriptIds。
            void refreshCurrent.current?.()
          }
        }
        return result
      } finally {
        if (currentScope.current && busyId)
          setBusy((current) => (current?.request === requestId ? null : current))
      }
    },
    [scope]
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  const overview = useMemo<BrowserUserScriptsOverview>(() => {
    if (snapshot.scope !== scope || snapshot.outcome.status !== 'ready')
      return {
        globalEnabled: true,
        currentUrl: toOptional(currentUrl),
        scripts: [],
      }

    return mapBrowserUserScriptsOverview(snapshot.outcome.overview)
  }, [currentUrl, scope, snapshot])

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

      const updated = await manage(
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

      if (updated.script?.enabled !== draft.enabled) {
        await manage({ action: 'set_enabled', id: draft.id, enabled: draft.enabled }, draft.id)
      }
      return draft.id
    },
    [manage]
  )

  return {
    overview,
    isLoading: snapshot.scope !== scope || snapshot.outcome.status === 'loading',
    error:
      snapshot.scope === scope && snapshot.outcome.status === 'error'
        ? snapshot.outcome.error
        : null,
    busyScriptId: busy?.scriptId ?? null,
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
