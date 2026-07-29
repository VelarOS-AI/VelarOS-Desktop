import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory/contracts'

import type { MemoryStoreOverview } from '@velaros/ipc'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import type { SystemMemoryConfigPatch } from '@hooks/app/provider/appContext.shared'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

export function useMemorySettings() {
  const { config, setConfig } = useSystemConfig().memory
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [diagnostics, setDiagnostics] = useState<Nullable<MemoryTreeDiagnosticsSnapshot>>(null)
  const [storeOverview, setStoreOverview] = useState<Nullable<MemoryStoreOverview>>(null)
  const [lastRun, setLastRun] = useState<Nullable<MemoryTreeDreamRunSummary>>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)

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
    // 后端读数与树诊断分开报错：后端面读不到不该把「记忆状态读不到」也一起说出来，
    // 那是两个不同的失败（一个是装配面，一个是树档本身）。
    try {
      setStoreOverview(Result.unwrap(await rendererIpc.settings.getMemoryStoreOverview()))
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.memoryBackendOverviewFailed'),
        description: AppError.getMessage(error),
      })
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

  /**
   * 手动重建派生索引 —— **唯一的重建入口**。
   *
   * 「过期」只是一条状态（`hasStaleDerivedIndex`），从不自动触发重建：全量嵌入是要花钱花时间的，
   * 它该由用户按下去，而不是被一次召回顺手拖起来。
   */
  const rebuildDerivedIndexes = useCallback(async (): Promise<void> => {
    if (rebuilding) return
    setRebuilding(true)
    try {
      const results = Result.unwrap(await rendererIpc.settings.rebuildMemoryDerivedIndexes())
      messageLatest.current.success({
        title: tLatest.current('settings.memoryBackendRebuildCompleted'),
        description: tLatest.current('settings.memoryBackendRebuildCompletedDescription', {
          indexed: results.reduce((total, result) => total + result.indexedCount, 0),
          orphans: results.reduce((total, result) => total + result.removedOrphanCount, 0),
        }),
      })
      await refresh()
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.memoryBackendRebuildFailed'),
        description: AppError.getMessage(error),
      })
    } finally {
      setRebuilding(false)
    }
  }, [messageLatest, rebuilding, refresh, tLatest])

  return {
    config,
    diagnostics,
    storeOverview,
    lastRun,
    loading,
    running,
    rebuilding,
    refresh,
    runNow,
    rebuildDerivedIndexes,
    updateConfig,
  }
}
