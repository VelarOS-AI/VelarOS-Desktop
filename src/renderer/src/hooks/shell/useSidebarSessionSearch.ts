import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChatSessionSearchResultGroup } from '@velaros/ipc'

import { isBlank, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { normalizeSearchText } from '@shared/searchText'
import { getSidebarSessionDisplayTitle } from '@/components/shell/sidebar/sidebarSessionList.shared'
import { type ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/index'
import { searchChatSessions } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useTimerScope } from '@/hooks/ui/useTimerScope'

const SearchDebounceMs = 250

interface SidebarSessionSearchResult {
  session: ChatSessionListItem
  title: string
}

export interface SidebarSessionSearchGroupView {
  group: ChatSessionSearchResultGroup
  session: Nullable<ChatSessionListItem>
  title: string
}

interface UseSidebarSessionSearchOptions {
  open: boolean
  sessions: ChatSessionListItem[]
  members: ChatSessionListItem[]
  chatFallbackTitle: string
}

interface SearchRequest {
  query: string
}

interface SearchState {
  request: SearchRequest
  outcome:
    | { status: 'idle' | 'loading' }
    | { status: 'ready'; groups: ChatSessionSearchResultGroup[] }
    | { status: 'error'; error: AppError }
}

const InitialSearchState: SearchState = { request: { query: '' }, outcome: { status: 'idle' } }

interface UseSidebarSessionSearchResult {
  query: string
  setQuery: (value: string) => void
  searching: boolean
  error: Nullable<AppError>
  retry: () => void
  hasContentQuery: boolean
  localResults: SidebarSessionSearchResult[]
  groupedResults: SidebarSessionSearchGroupView[]
}

export function useSidebarSessionSearch({
  open,
  sessions,
  members,
  chatFallbackTitle,
}: UseSidebarSessionSearchOptions): UseSidebarSessionSearchResult {
  const timers = useTimerScope('useSidebarSessionSearch')
  const [state, setState] = useState(InitialSearchState)
  const { request, outcome } = state
  const query = request.query
  const hasContentQuery = !isBlank(normalizeSearchText(query))
  const setQuery = useCallback((value: string): void => {
    setState({
      request: { query: value },
      outcome: { status: isBlank(normalizeSearchText(value)) ? 'idle' : 'loading' },
    })
  }, [])
  const retry = useCallback((): void => {
    setState((current) => ({
      request: { ...current.request },
      outcome: { status: 'loading' },
    }))
  }, [])

  const localResults = useMemo<SidebarSessionSearchResult[]>(
    () =>
      sessions.map((session) => ({
        session,
        title: getSidebarSessionDisplayTitle(session, {
          chat: chatFallbackTitle,
        }),
      })),
    [chatFallbackTitle, sessions]
  )

  const groupedResults = useMemo<SidebarSessionSearchGroupView[]>(() => {
    if (outcome.status !== 'ready') return []

    return outcome.groups.map((group) => {
      // 搜索结果的 sessionId 是成员会话 id；本地列表项的 id 是 folder id。
      const session = toNullable(
        members.find(
          (item) => item.folderId === group.folderId && item.memberSessionId === group.sessionId
        )
      )

      const title =
        group.title.trim() ||
        (session
          ? getSidebarSessionDisplayTitle(session, { chat: chatFallbackTitle })
          : chatFallbackTitle)

      return { group, session, title }
    })
  }, [chatFallbackTitle, members, outcome])

  useEffect(() => {
    if (!open) setState(InitialSearchState)
  }, [open])

  useEffect(() => {
    if (!open || isBlank(normalizeSearchText(request.query))) return

    let cancelled = false

    const lease = timers.after(SearchDebounceMs, () => {
      void searchChatSessions({
        query: request.query.trim(),
        limit: 50,
      })
        .then((groups) => {
          if (cancelled) return
          setState((current) =>
            current.request === request
              ? { request, outcome: { status: 'ready', groups } }
              : current
          )
        })
        .catch((error: unknown) => {
          if (cancelled) return
          setState((current) =>
            current.request === request
              ? { request, outcome: { status: 'error', error: AppError.from(error) } }
              : current
          )
        })
    })

    return () => {
      cancelled = true
      lease.cancel()
    }
  }, [open, request, timers])

  return {
    query,
    setQuery,
    searching: outcome.status === 'loading',
    error: outcome.status === 'error' ? outcome.error : null,
    retry,
    hasContentQuery,
    localResults,
    groupedResults,
  }
}
