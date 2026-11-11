import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatDebugContext, ChatDebugTracePage, ChatDebugTraceRequest } from '@velaros/ipc'

import { isNotNull } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { rendererIpc } from '@/ipc'
import {
  type DebugTraceBranch,
  debugTraceRefreshCursor,
  mergeDebugTraceBranches,
  mergeDebugTracePage,
} from '@/utils/debug/debugTurns'

/** 运行推进时两次增量重读至少隔多久，毫秒：流事件一秒几十个，不能每个都读一遍追踪。 */
const RefreshIntervalMs = 1_500

interface DebugTurnTraceInput {
  open: boolean
  sessionId: string
  contextId: Nullable<string>
  /** 读哪条支线；null 是根会话。 */
  branch: Nullable<string>
  /** 运行推进的标记：它一变就排一次增量重读。 */
  revision: string
}

/**
 * 调试面板「回合」分区的数据：面板打开、换会话或换支线时整页读；之后 revision 每变一次排一次增量重读
 * （只读最后一个回合及之后的），两次之间至少隔 RefreshIntervalMs。晚到的旧结果按代次丢掉。
 */
export function useDebugTurnTrace({
  open,
  sessionId,
  contextId,
  branch,
  revision,
}: DebugTurnTraceInput): {
  page: Nullable<ChatDebugTracePage>
  contexts: readonly ChatDebugContext[]
  branches: DebugTraceBranch[]
  loading: boolean
  error: Nullable<string>
  reload: () => void
} {
  const [page, setPage] = useState<Nullable<ChatDebugTracePage>>(null)
  const [catalog, setCatalog] = useState<{
    sessionId: string
    contextId: Nullable<string>
    branches: DebugTraceBranch[]
    contexts: readonly ChatDebugContext[]
  }>({
    sessionId,
    contextId: null,
    branches: [],
    contexts: [],
  })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const pageRef = useRef(page)
  pageRef.current = page
  const timers = useTimerScope('useDebugTurnTrace')
  const generation = useRef(0)
  const queryKey = JSON.stringify([sessionId, contextId, branch])
  const currentQuery = useRef(queryKey)
  currentQuery.current = queryKey
  const lastLoadAt = useRef(0)
  // 已经读到的运行进度：整页读时记下当时的 revision，没变过就不排增量重读
  const latestRevision = useRef(revision)
  latestRevision.current = revision
  const coveredRevision = useRef(revision)

  const load = useCallback(
    async (incremental: boolean): Promise<void> => {
      const id = ++generation.current
      const cursor = incremental ? debugTraceRefreshCursor(pageRef.current) : null
      lastLoadAt.current = Date.now()
      setLoading(true)
      try {
        const request: ChatDebugTraceRequest = { sessionId }
        if (contextId) request.contextId = contextId
        if (branch) request.branch = branch
        if (isNotNull(cursor)) request.cursor = cursor
        const result = await rendererIpc.chat.getDebugTrace(request)
        if (generation.current !== id || currentQuery.current !== queryKey) return
        if (!result.ok) throw new AppError('UNAVAILABLE', result.error.message)
        setPage((current) => mergeDebugTracePage(current, result.data, cursor))
        setCatalog((current) => ({
          sessionId,
          contextId: result.data.contextId,
          contexts: result.data.contexts,
          branches: mergeDebugTraceBranches(
            current.sessionId === sessionId && current.contextId === result.data.contextId
              ? current.branches
              : [],
            result.data
          ),
        }))
        setError(null)
      } catch (failure) {
        if (generation.current === id && currentQuery.current === queryKey)
          setError(AppError.getMessage(failure))
      } finally {
        if (generation.current === id && currentQuery.current === queryKey) setLoading(false)
      }
    },
    [sessionId, contextId, branch, queryKey]
  )

  useEffect(() => {
    ++generation.current
    setPage(null)
    setError(null)
    setLoading(false)
    coveredRevision.current = latestRevision.current
    if (open) void load(false)
    return () => {
      ++generation.current
    }
  }, [open, load])

  useEffect(() => {
    if (!open || coveredRevision.current === revision) return
    const wait = Math.max(0, lastLoadAt.current + RefreshIntervalMs - Date.now())
    const timer = timers.after(
      wait,
      () => {
        coveredRevision.current = revision
        void load(true)
      },
      { label: 'debug-turns.refresh' }
    )
    return () => {
      timer.cancel()
    }
  }, [open, revision, load, timers])

  const reload = useCallback(() => void load(false), [load])
  const visiblePage =
    page?.sessionId === (branch ?? sessionId) && (!contextId || page.contextId === contextId)
      ? page
      : null
  return {
    page: visiblePage,
    contexts: catalog.sessionId === sessionId ? catalog.contexts : [],
    branches:
      catalog.sessionId === sessionId && catalog.contextId === visiblePage?.contextId
        ? catalog.branches
        : [],
    loading,
    error,
    reload,
  }
}
