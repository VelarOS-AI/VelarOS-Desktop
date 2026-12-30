import { useEffect, useMemo, useState } from 'react'
import type { ChatDebugTracePage } from '@velaros/ipc'
import { Log, toOptional } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { rendererIpc } from '@/ipc'
import {
  debugRunTimeline,
  debugTraceRefreshCursor,
  mergeDebugTraceBranches,
  mergeDebugTracePage,
} from '@/utils/debug/debugTurns'
import type { useDebugTurnTrace } from './useDebugTurnTrace'

interface Source {
  contextId: string
  branch?: string
  live: boolean
}

interface Archive {
  pages: Map<string, { page: ChatDebugTracePage; live: boolean }>
  error: Nullable<string>
  owner: string
}

function sourceKey(source: Source) {
  return JSON.stringify([source.contextId, source.branch])
}

/** 当前主会话先显示。历史和支线串行分批读取，只在刷新时重读已结束的来源。 */
export function useDebugRuns(
  sessionId: string,
  trace: ReturnType<typeof useDebugTurnTrace>,
  open: boolean
) {
  const [refresh, setRefresh] = useState(0)
  const owner = JSON.stringify([sessionId, open, refresh])
  const [archive, setArchive] = useState<Archive>({ owner, pages: new Map(), error: null })
  const [selection, select] =
    useState<Nullable<{ key: string; branch?: string; contextId?: string }>>(null)
  const root = trace.page
  const [job, setJob] =
    useState<Nullable<{ owner: string; root: ChatDebugTracePage; previous: Archive['pages'] }>>(
      null
    )
  const reading = job?.owner === owner
  const [covered, setCovered] = useState<Nullable<ChatDebugTracePage>>(null)
  useEffect(() => {
    setArchive({ owner, pages: new Map(), error: null })
    setCovered(null)
    setJob(null)
  }, [owner])
  useEffect(() => select(null), [sessionId, open])
  useEffect(() => {
    if (!open || !root || trace.loading || reading || root === covered || archive.owner !== owner)
      return
    if (!root.branches.length && !root.contexts.some((context) => context.id !== root.contextId))
      return
    setJob({ owner, root, previous: archive.pages })
  }, [open, owner, root, trace.loading, reading, covered, archive.owner, archive.pages])
  useEffect(() => {
    if (!job || job.owner !== owner) return
    let cancelled = false
    const current = job.root
    const sources: Source[] = current.contexts
      .filter((context) => context.id !== current.contextId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((context) => ({ contextId: context.id, live: false }))
    const addBranches = (page: ChatDebugTracePage) => {
      if (!page.contextId) return
      for (const branch of page.branches)
        sources.push({
          contextId: page.contextId,
          branch: branch.sessionId,
          live: branch.status === 'active' && page.contextId === current.contextId,
        })
    }
    addBranches(current)
    const read = async () => {
      let error: Nullable<string> = null
      for (const source of sources) {
        const key = sourceKey(source)
        const cached = job.previous.get(key)
        const previous = cached?.page
        if (previous && !previous.omitted && !source.live && !cached.live) {
          if (!source.branch) addBranches(previous)
          continue
        }
        try {
          const cursor = previous?.omitted ? null : debugTraceRefreshCursor(previous ?? null)
          let before = 0
          let page: Nullable<ChatDebugTracePage> = null
          for (;;) {
            const result = await rendererIpc.chat.getDebugTrace({
              sessionId,
              contextId: source.contextId,
              branch: source.branch,
              methodsOnly: true,
              ...(cursor ? { cursor } : { recentBefore: before }),
            })
            if (cancelled) return
            if (!result.ok) throw new AppError('UNAVAILABLE', result.error.message)
            const data = result.data
            if (
              data.contextId !== source.contextId ||
              data.sessionId !== (source.branch ?? sessionId)
            )
              break
            if (before && (data.turns.at(-1)?.sequence ?? before) >= before) break
            if (page) page = { ...data, turns: [...data.turns, ...page.turns] }
            else page = mergeDebugTracePage(previous ?? null, data, cursor)
            const snapshot = page
            setArchive((state) =>
              state.owner === owner
                ? {
                    ...state,
                    pages: new Map(state.pages).set(key, { page: snapshot, live: source.live }),
                  }
                : state
            )
            if (cursor || !data.omitted || !data.turns.length) break
            before = data.turns[0]!.sequence
          }
          if (page && !source.branch) addBranches(page)
        } catch (failure) {
          if (cancelled) return
          Log.tag('DebugRuns').caught('读取历史运行摘要失败', failure)
          error = AppError.getMessage(failure)
        }
      }
      if (!cancelled) {
        setArchive((state) => (state.error === error ? state : { ...state, error }))
        setCovered(current)
        setJob(null)
      }
    }
    void read()
    return () => {
      cancelled = true
    }
  }, [job, owner, sessionId])
  const pages = useMemo(() => {
    if (!root) return []
    const contexts = new Set(root.contexts.map((item) => item.id))
    const history =
      archive.owner === owner
        ? [...archive.pages.values()]
            .map((entry) => entry.page)
            .filter(
              (page) =>
                page.contextId &&
                contexts.has(page.contextId) &&
                !(page.contextId === root.contextId && page.sessionId === sessionId)
            )
        : []
    return [...history, root]
  }, [root, archive, owner, sessionId])
  const groups = useMemo(() => debugRunTimeline(sessionId, pages), [sessionId, pages])
  const runs = useMemo(() => [...groups.values()].reverse(), [groups])
  const branches = useMemo(
    () => pages.reduce((list, page) => mergeDebugTraceBranches(list, page), trace.branches),
    [pages, trace.branches]
  )
  const selected = selection?.branch
    ? runs.find(
        (run) => run.branch === selection.branch && run.page.contextId === selection.contextId
      )
    : groups.get(selection?.key ?? '')
  const active = selected ?? runs.at(0)
  return {
    rootSessionId: sessionId,
    groups,
    branches,
    selected: active?.key ?? '',
    selectRun: (key: string) => select({ key }),
    page: active?.page ?? null,
    branch: active?.branch ?? null,
    setBranch: (branch: string) =>
      select({ key: '', branch, contextId: toOptional(active?.page.contextId) }),
    loading: trace.loading || reading,
    error: trace.error ?? (archive.owner === owner ? archive.error : null),
    reload: () => {
      setRefresh((value) => value + 1)
      trace.reload()
    },
  }
}
