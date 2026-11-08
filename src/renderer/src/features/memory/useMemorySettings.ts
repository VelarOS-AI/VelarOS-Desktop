import { useCallback, useEffect, useState } from 'react'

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

/** 长期记忆设置：总开关，和按作用域列出的已存记忆（看正文、删掉）。 */
export function useMemorySettings() {
  const memoryConfig = useAppConfig().memory
  const { config, setConfig } = memoryConfig
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [scopes, setScopes] = useState<MemoryScopeView[]>([])
  const [loading, setLoading] = useState(true)

  const showError = useCallback(
    (title: 'settings.memoryLoadFailed' | 'settings.memoryRemoveFailed', error: unknown): void => {
      messageLatest.current.error({
        title: tLatest.current(title),
        description: translateAppErrorMessage(locale, error),
      })
    },
    [locale, messageLatest, tLatest]
  )

  // 设置页按选定的作用域读取记忆条目。
  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      const summaries = Result.unwrap(await rendererIpc.settings.listMemoryScopes())
      setScopes(
        await Promise.all(
          summaries.map(async (summary) => ({
            ...summary,
            entries: Result.unwrap(await rendererIpc.settings.listMemoryEntries(summary.scope)),
          }))
        )
      )
    } catch (error) {
      showError('settings.memoryLoadFailed', error)
    } finally {
      setLoading(false)
    }
  }, [showError])

  useEffect(() => {
    void refresh()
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
      try {
        Result.unwrap(await rendererIpc.settings.removeMemoryEntry(scope, entry.id))
        messageLatest.current.success({
          title: tLatest.current('settings.memoryRemoved', { title: entry.title }),
        })
        await refresh()
        return true
      } catch (error) {
        showError('settings.memoryRemoveFailed', error)
        return false
      }
    },
    [messageLatest, refresh, showError, tLatest]
  )

  return {
    enabled: config?.enabled ?? false,
    configStatus: memoryConfig,
    setEnabled,
    scopes,
    loading,
    refresh,
    remove,
  }
}
