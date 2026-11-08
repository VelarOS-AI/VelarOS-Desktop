import { useCallback, useLayoutEffect, useRef, useState } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'
import type { MemoryEntry, MemoryScopeSummary } from '@velaros-ai/velaros/memory/contracts'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

/** 一个有记忆的作用域和它里面的条目。 */
export interface MemoryScopeView extends MemoryScopeSummary {
  entries: MemoryEntry[]
}

interface MemoryListSnapshot {
  scopes: MemoryScopeView[]
  loading: boolean
  error: Nullable<AppError>
}

interface MemoryListOwner {
  request: Nullable<symbol>
}

const log = Log.tag('memory-settings')

/** 长期记忆设置：总开关，和按作用域列出的已存记忆（看正文、删掉）。 */
export function useMemorySettings() {
  const memoryConfig = useAppConfig().memory
  const { config, setConfig } = memoryConfig
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [snapshot, setSnapshot] = useState<MemoryListSnapshot>({
    scopes: [],
    loading: true,
    error: null,
  })
  const currentOwner = useRef<Nullable<MemoryListOwner>>(null)

  const showError = useCallback(
    (title: 'settings.memoryLoadFailed' | 'settings.memoryRemoveFailed', error: unknown): void => {
      messageLatest.current.error({
        title: tLatest.current(title),
        description: translateAppErrorMessage(locale, error),
      })
    },
    [locale, messageLatest, tLatest]
  )
  const showErrorRef = useRef(showError)
  useLayoutEffect(() => {
    showErrorRef.current = showError
  }, [showError])

  // 设置页按选定的作用域读取记忆条目。
  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('memory-list')
    owner.request = request
    setSnapshot((current) => ({ ...current, loading: true, error: null }))
    try {
      const summaries = Result.unwrap(await rendererIpc.settings.listMemoryScopes())
      if (currentOwner.current !== owner || owner.request !== request) return
      const scopes = await Promise.all(
        summaries.map(async (summary) => ({
          ...summary,
          entries: Result.unwrap(await rendererIpc.settings.listMemoryEntries(summary.scope)),
        }))
      )
      if (currentOwner.current !== owner || owner.request !== request) return
      setSnapshot({ scopes, loading: false, error: null })
    } catch (error) {
      log.caught('Failed to load memory entries', error)
      if (currentOwner.current !== owner || owner.request !== request) return
      const failure = AppError.from(error, 'IPC')
      setSnapshot((current) => ({ ...current, loading: false, error: failure }))
      showErrorRef.current('settings.memoryLoadFailed', failure)
    }
  }, [])

  useLayoutEffect(() => {
    const owner: MemoryListOwner = { request: null }
    currentOwner.current = owner
    void refresh()
    return () => {
      if (currentOwner.current === owner) currentOwner.current = null
    }
  }, [refresh])

  const setEnabled = useCallback(
    (enabled: boolean): void => {
      void setConfig({ enabled })
    },
    [setConfig]
  )

  /** 删掉一条记忆；成功返回 true，界面据此关掉确认框。 */
  const remove = useCallback(
    async (scope: string, entry: MemoryEntry): Promise<boolean> => {
      if (!currentOwner.current) return false
      try {
        Result.unwrap(await rendererIpc.settings.removeMemoryEntry(scope, entry.id))
      } catch (error) {
        log.caught('Failed to remove memory entry', error, { scope, entryId: entry.id })
        if (currentOwner.current) showErrorRef.current('settings.memoryRemoveFailed', error)
        return false
      }
      const owner = currentOwner.current
      if (owner) {
        // 删除已被 Main 确认；此前读取不再有权把该条目放回来。
        owner.request = null
        setSnapshot((current) => ({
          ...current,
          loading: false,
          scopes: current.scopes.flatMap((view) => {
            if (view.scope !== scope) return [view]
            const entries = view.entries.filter((item) => item.id !== entry.id)
            return entries.length ? [{ ...view, count: entries.length, entries }] : []
          }),
        }))
        messageLatest.current.success({
          title: tLatest.current('settings.memoryRemoved', { title: entry.title }),
        })
        await refresh()
      }
      return true
    },
    [messageLatest, refresh, tLatest]
  )

  return {
    enabled: config?.enabled ?? false,
    configStatus: memoryConfig,
    setEnabled,
    ...snapshot,
    refresh,
    remove,
  }
}
