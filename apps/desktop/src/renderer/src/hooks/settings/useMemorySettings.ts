import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory/contracts'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import type { SystemMemoryConfigPatch } from '@hooks/app/provider/appContext.shared'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

export function useMemorySettings() {
  const { config, setConfig } = useSystemConfig().memory
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [diagnostics, setDiagnostics] = useState<Nullable<MemoryTreeDiagnosticsSnapshot>>(null)
  const [lastRun, setLastRun] = useState<Nullable<MemoryTreeDreamRunSummary>>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setDiagnostics(Result.unwrap(await rendererIpc.settings.getMemoryTreeDiagnostics()))
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.memoryDiagnosticsFailed'),
        description: AppError.getMessage(error),
      })
    } finally {
      setLoading(false)
    }
  }, [messageLatest, tLatest])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const updateConfig = useCallback(
    (patch: SystemMemoryConfigPatch): void => {
      void setConfig(patch).then((result) => {
        if (result.ok) return
        messageLatest.current.error({
          title: tLatest.current('settings.memoryConfigSaveFailed'),
          description: AppError.fromJSON(result.error).message,
        })
      })
    },
    [messageLatest, setConfig, tLatest]
  )

  const runNow = useCallback(async (): Promise<void> => {
    if (running) return
    setRunning(true)
    try {
      const run = Result.unwrap(await rendererIpc.settings.runMemoryDreamNow())
      setLastRun(run)
      messageLatest.current.success({
        title: tLatest.current('settings.memoryRunCompleted'),
        description: tLatest.current('settings.memoryRunCompletedDescription', {
          count: run.acceptedCount,
          version: run.treeVersionAfter,
        }),
      })
      await refresh()
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.memoryRunFailed'),
        description: AppError.getMessage(error),
      })
    } finally {
      setRunning(false)
    }
  }, [messageLatest, refresh, running, tLatest])

  return {
    config,
    diagnostics,
    lastRun,
    loading,
    running,
    refresh,
    runNow,
    updateConfig,
  }
}
