import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type {
  MemoryDreamRunResult as MemoryTreeDreamRunSummary,
  MemoryTreeDiagnostics as MemoryTreeDiagnosticsSnapshot,
} from '@velaros-ai/memory/contracts'

import type { MemoryStoreOverview } from '@velaros/ipc'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import type { SystemMemoryConfigPatch } from '@hooks/app/provider/appContext.shared'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import { useEmbeddingSettings } from './useEmbeddingSettings'

/** 记忆树档的 id。树档专属读数只在它真的是当前权威层时才有意义。 */
const TreeBackendId = 'tree'

export function useMemorySettings() {
  const { config, setConfig } = useAppConfig().memory
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [treeDiagnostics, setTreeDiagnostics] =
    useState<Nullable<MemoryTreeDiagnosticsSnapshot>>(null)
  const [storeOverview, setStoreOverview] = useState<Nullable<MemoryStoreOverview>>(null)
  const [lastRun, setLastRun] = useState<Nullable<MemoryTreeDreamRunSummary>>(null)
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [rebuilding, setRebuilding] = useState(false)
  const embedding = useEmbeddingSettings()

  /**
   * **读数只有一个权威源**：条数 / 待整理 / 版本一律来自当前后端自己的 `inspect()`。
   *
   * 这里曾经是两条路——界面显示的是记忆树诊断，真实写入/召回走的是窄端口后端。出厂权威层
   * 换成文件记忆之后，两条路就分叉了：用户聊了一周，设置页显示「Evidence 0 条 · 树版本 v0」，
   * 紧挨着写「记忆 37 条」。第一反应必然是「记忆坏了」。
   */
  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    let overview: Nullable<MemoryStoreOverview> = null
    try {
      overview = Result.unwrap(await rendererIpc.settings.getMemoryStoreOverview())
      setStoreOverview(overview)
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.memoryDiagnosticsFailed'),
        description: AppError.getMessage(error),
      })
    } finally {
      setLoading(false)
    }

    // 树档专属读数（概念/经历/关系/树节点）只在树档在跑时才去问——对文件后端而言那是一个
    // 恒为 0 的空库读数，读了只会在界面上多出一行假话。
    if (overview?.active.id !== TreeBackendId) {
      setTreeDiagnostics(null)
      return
    }
    try {
      setTreeDiagnostics(Result.unwrap(await rendererIpc.settings.getMemoryTreeDiagnostics()))
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.memoryTreeDiagnosticsFailed'),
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

  /**
   * 「现在整理」只在后端声明了 `dream` 时存在。
   *
   * 文件后端写入即最终态，没有整理管线；把按钮一直摆在那里，用户每按一次都在整理 0 条，
   * 而这看起来完全像一个坏掉的功能。
   */
  const canConsolidate = !!storeOverview?.active.verbs.includes('dream')

  const runNow = useCallback(async (): Promise<void> => {
    if (running) return
    setRunning(true)
    try {
      const run = Result.unwrap(await rendererIpc.settings.consolidateMemoryNow())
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

  return useMemo(
    () => ({
      config,
      embedding,
      storeOverview,
      /** 树档专属读数；非树档时为 null（不是 0，是「这个概念不存在」）。 */
      treeDiagnostics,
      canConsolidate,
      lastRun,
      loading,
      running,
      rebuilding,
      refresh,
      runNow,
      rebuildDerivedIndexes,
      updateConfig,
    }),
    [
      canConsolidate,
      config,
      embedding,
      lastRun,
      loading,
      rebuildDerivedIndexes,
      rebuilding,
      refresh,
      runNow,
      running,
      storeOverview,
      treeDiagnostics,
      updateConfig,
    ]
  )
}
