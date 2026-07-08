import { useEffect, useMemo, useState } from 'react'

import type { ChatSessionSearchResultGroup } from '@velaros/core/types'
import {
  normalizeSessionSearchText,
} from '@velaros/core/utils/sessionSearchText'

import type { ChatSessionListItem } from '@hooks/chat'
import { searchChatSessions } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useTimerScope } from '@hooks/generic'
import { getSidebarSessionDisplayTitle } from '@/components/shell/sidebar/sidebarSessionList.shared'
import type { PageSessionKind } from '@/config/pages.config'

const SearchDebounceMs = 250

export interface SidebarSessionSearchResult {
  session: ChatSessionListItem
  title: string
}

export interface SidebarSessionSearchGroupView {
  group: ChatSessionSearchResultGroup
  session: Nullable<ChatSessionListItem>
  title: string
}

export interface UseSidebarSessionSearchLabels {
  chatFallbackTitle: string
  chatKindLabel: string
}

export interface UseSidebarSessionSearchOptions extends UseSidebarSessionSearchLabels {
  open: boolean
  sessions: ChatSessionListItem[]
  sessionKind: PageSessionKind
}

export interface UseSidebarSessionSearchResult {
  query: string
  setQuery: (value: string) => void
  searching: boolean
  normalizedQuery: string
  hasContentQuery: boolean
  localResults: SidebarSessionSearchResult[]
  groupedResults: SidebarSessionSearchGroupView[]
}

export function useSidebarSessionSearch({
  open,
  sessions,
  sessionKind,
  chatFallbackTitle,
  chatKindLabel,
}: UseSidebarSessionSearchOptions): UseSidebarSessionSearchResult {
  const timers = useTimerScope('useSidebarSessionSearch')
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [remoteGroups, setRemoteGroups] = useState<ChatSessionSearchResultGroup[]>([])
  const normalizedQuery = useMemo(() => normalizeSessionSearchText(query), [query])
  const hasContentQuery = !normalizedQuery.isBlank

  const localResults = useMemo<SidebarSessionSearchResult[]>(
    () =>
      sessions
        .filter((session) => session.kind !== 'memory')
        .map((session) => {
          const title = getSidebarSessionDisplayTitle(session, {
            chat: chatFallbackTitle,
          })
          const searchableText = normalizeSessionSearchText(
            [
              title,
              session.workspaceTitle,
              session.workspaceRoot ?? '',
              session.browserSiteUrl ?? '',
              chatKindLabel,
              session.id,
              session.memberSessionId,
            ].join(' ')
          )

          return { session, title, searchableText }
        })
        .filter((item) => !normalizedQuery || item.searchableText.includes(normalizedQuery))
        .map(({ session, title }) => ({ session, title })),
    [chatFallbackTitle, chatKindLabel, normalizedQuery, sessions]
  )

  const groupedResults = useMemo<SidebarSessionSearchGroupView[]>(() => {
    if (searching || remoteGroups.isEmpty) return []

    return remoteGroups.map((group) => {
      // 搜索结果的 sessionId 是成员会话 id；本地列表项的 id 是 folder id。
      const session = toNullable(sessions.find((item) => item.memberSessionId === group.sessionId))
      const title =
        group.title.trim() ||
        (session
          ? getSidebarSessionDisplayTitle(session, {
              chat: chatFallbackTitle,
            })
          : group.sessionId)

      return { group, session, title }
    })
  }, [
    chatFallbackTitle,
    remoteGroups,
    searching,
    sessions,
  ])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setSearching(false)
      setRemoteGroups([])
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      setSearching(false)
      setRemoteGroups([])
      return
    }

    let cancelled = false
    setSearching(true)

    const lease = timers.after(SearchDebounceMs, () => {
      void searchChatSessions({
        query: query.trim(),
        kinds: [sessionKind],
        limit: hasContentQuery ? 50 : undefined,
      })
        .then((groups) => {
          if (cancelled) return
          setRemoteGroups(groups)
        })
        .catch(() => {
          if (!cancelled) setRemoteGroups([])
        })
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    })

    return () => {
      cancelled = true
      lease.cancel()
    }
  }, [hasContentQuery, open, query, sessionKind, timers])

  return {
    query,
    setQuery,
    searching,
    normalizedQuery,
    hasContentQuery,
    localResults,
    groupedResults,
  }
}
