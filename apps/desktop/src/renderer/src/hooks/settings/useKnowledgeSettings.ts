import { useCallback, useEffect, useMemo, useState } from 'react'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { KnowledgeDiagnostics } from '@velaros-ai/memory/knowledge/contracts'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

/**
 * 知识库（工作区文档/代码索引）的最小诊断读数。
 *
 * 在此之前 knowledge 的三条 IPC 通道全是零调用者：主进程注册了、renderer 门面铺好了、
 * 界面上一个入口都没有。用户在配置文件里看得到 `knowledgeEmbedding`，却在设置页找不到
 * 任何知识库的痕迹——于是整个向量/文档栈在默认路径上从未被人打开过。
 *
 * 这里只做**诊断卡**：看得见索引里有多少文档、有没有失败、本次运行同步过哪些工作区。
 * 同步与重建仍由项目打开生命周期和 `knowledge:*` 工具驱动，不在设置页再开一套手动入口。
 */
export function useKnowledgeSettings() {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const [diagnostics, setDiagnostics] = useState<Nullable<KnowledgeDiagnostics>>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async (): Promise<void> => {
    setLoading(true)
    try {
      setDiagnostics(Result.unwrap(await rendererIpc.settings.getKnowledgeDiagnostics()))
    } catch (error) {
      messageLatest.current.error({
        title: tLatest.current('settings.knowledgeDiagnosticsFailed'),
        description: AppError.getMessage(error),
      })
    } finally {
      setLoading(false)
    }
  }, [messageLatest, tLatest])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /** 本次运行最近一次同步的时刻；从没同步过时为 null（诚实回答，不冒充成 0）。 */
  const lastSyncedAt = useMemo((): Nullable<number> => {
    const timestamps = (diagnostics?.workspaceSyncs ?? []).map((sync) => sync.lastSyncedAt)
    return timestamps.length > 0 ? Math.max(...timestamps) : null
  }, [diagnostics])

  return useMemo(
    () => ({
      diagnostics,
      lastSyncedAt,
      syncedWorkspaceCount: diagnostics?.workspaceSyncs.length ?? 0,
      loading,
      refresh,
    }),
    [diagnostics, lastSyncedAt, loading, refresh]
  )
}
