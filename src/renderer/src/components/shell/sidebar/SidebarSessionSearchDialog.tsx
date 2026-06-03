import { type ReactElement, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'

import type { ChatSessionSearchResultGroup } from '@velaros/core/types'
import { Button } from '@velaros/ui-foundation/buttons/Button'
import { Text } from '@velaros/ui-foundation/display/Text'
import { Input } from '@velaros/ui-foundation/forms/Input'
import { ScrollArea } from '@velaros/ui-foundation/layout/ScrollArea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui-foundation/overlays/Dialog'

import type { ChatSession } from '@hooks/chat'
import { useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { getSidebarSessionDisplayTitle } from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

const SearchDebounceMs = 250

interface SidebarSessionSearchDialogProps {
  open: boolean
  sessions: ChatSession[]
  sessionKind: ChatSession['kind']
  activeSessionId: string
  onOpenChange: (open: boolean) => void
  onNavigateChat: () => void
  onNavigateDev: () => void
  onSelectSession: (sessionId: string) => void
}

interface SidebarSessionSearchResult {
  session: ChatSession
  title: string
}

interface SidebarSessionSearchGroupView {
  group: ChatSessionSearchResultGroup
  session: Nullable<ChatSession>
  title: string
}

function normalizeSessionSearchText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function extractHighlightTerms(query: string): string[] {
  return query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2)
    .unique()
}

function formatSessionSearchTime(locale: string, timestamp: number): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp))
}

function renderHighlightedSnippet(snippet: string, query: string): ReactNode {
  const terms = extractHighlightTerms(query)
  if (terms.isEmpty || snippet.isBlank) {
    return snippet
  }

  const pattern = new RegExp(
    `(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi'
  )
  const parts = snippet.split(pattern)

  return parts.map((part, index) => {
    const highlighted = terms.includes(part.toLocaleLowerCase())
    if (!highlighted) {
      return part
    }

    return (
      <mark key={`${part}-${index}`} className={styles.sessionSearchHighlight}>
        {part}
      </mark>
    )
  })
}

export function SidebarSessionSearchDialog({
  open,
  sessions,
  sessionKind,
  activeSessionId,
  onOpenChange,
  onNavigateChat,
  onNavigateDev,
  onSelectSession,
}: SidebarSessionSearchDialogProps): ReactElement {
  const { locale, t } = useI18n()
  const timers = useTimerScope('SidebarSessionSearchDialog')
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchWarning, setSearchWarning] = useState<Nullable<string>>(null)
  const [remoteGroups, setRemoteGroups] = useState<ChatSessionSearchResultGroup[]>([])
  const chatFallbackTitle = t('sidebar.newChat')
  const devFallbackTitle = t('sidebar.newDevSession')
  const chatKindLabel = t('common.chat')
  const devKindLabel = t('sidebar.devSessionBadge')
  const normalizedQuery = useMemo(() => normalizeSessionSearchText(query), [query])
  const hasContentQuery = !normalizedQuery.isBlank

  const localResults = useMemo<SidebarSessionSearchResult[]>(
    () =>
      sessions
        .map((session) => {
          const title = getSidebarSessionDisplayTitle(session, {
            chat: chatFallbackTitle,
            dev: devFallbackTitle,
          })
          const searchableText = normalizeSessionSearchText(
            `${title} ${session.kind === 'dev' ? devKindLabel : chatKindLabel} ${session.id}`
          )

          return { session, title, searchableText }
        })
        .filter((item) => !normalizedQuery || item.searchableText.includes(normalizedQuery))
        .map(({ session, title }) => ({ session, title })),
    [chatFallbackTitle, chatKindLabel, devFallbackTitle, devKindLabel, normalizedQuery, sessions]
  )

  const groupedResults = useMemo<SidebarSessionSearchGroupView[]>(() => {
    if (!hasContentQuery || searching || remoteGroups.isEmpty) {
      return []
    }

    return remoteGroups.map((group) => {
      const session = toNullable(sessions.find((item) => item.id === group.sessionId))
      const title =
        group.title.trim() ||
        (session
          ? getSidebarSessionDisplayTitle(session, {
              chat: chatFallbackTitle,
              dev: devFallbackTitle,
            })
          : group.sessionId)

      return { group, session, title }
    })
  }, [
    chatFallbackTitle,
    devFallbackTitle,
    hasContentQuery,
    remoteGroups,
    searching,
    sessions,
  ])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setSearching(false)
      setSearchWarning(null)
      setRemoteGroups([])
    }
  }, [open])

  useEffect(() => {
    if (!open || !hasContentQuery) {
      setSearching(false)
      setSearchWarning(null)
      setRemoteGroups([])
      return
    }

    let cancelled = false
    setSearching(true)

    const lease = timers.after(SearchDebounceMs, () => {
      void rendererIpc.chat
        .searchSessions({
          query: query.trim(),
          kinds: [sessionKind],
          limit: 20,
        })
        .then((result) => {
          if (cancelled) {
            return
          }

          if (!result.ok) {
            setRemoteGroups([])
            setSearchWarning(null)
            return
          }

          setRemoteGroups(result.data.groups)
          setSearchWarning(toNullable(result.data.warning))
        })
        .finally(() => {
          if (!cancelled) {
            setSearching(false)
          }
        })
    })

    return () => {
      cancelled = true
      lease.cancel()
    }
  }, [hasContentQuery, open, query, sessionKind, timers])

  const handleSelectSession = useCallback(
    (session: ChatSession): void => {
      onSelectSession(session.id)
      if (session.kind === 'dev') {
        onNavigateDev()
      } else {
        onNavigateChat()
      }
      onOpenChange(false)
    },
    [onNavigateChat, onNavigateDev, onOpenChange, onSelectSession]
  )

  const handleSelectGroup = useCallback(
    (view: SidebarSessionSearchGroupView): void => {
      if (view.session) {
        handleSelectSession(view.session)
        return
      }

      onSelectSession(view.group.sessionId)
      if (view.group.kind === 'dev') {
        onNavigateDev()
      } else {
        onNavigateChat()
      }
      onOpenChange(false)
    },
    [handleSelectSession, onNavigateChat, onNavigateDev, onOpenChange, onSelectSession]
  )

  // 三种互斥状态：浏览（空查询）/ 搜索中 / 已出结果，避免“搜索中”与列表同时呈现。
  const mode: 'browse' | 'searching' | 'results' = !hasContentQuery
    ? 'browse'
    : searching
      ? 'searching'
      : 'results'
  const showGroupedResults = mode === 'results'
  const showLocalResults = mode === 'browse'
  const showWarning = mode === 'results' && isPresent(searchWarning)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={styles.sessionSearchDialog}>
        <DialogHeader>
          <DialogTitle>{t('sidebar.sessionSearchTitle')}</DialogTitle>
        </DialogHeader>

        <div className={styles.sessionSearchField}>
          <MagnifyingGlassIcon className={styles.sessionSearchFieldIcon} size={16} />
          <Input
            autoFocus
            size="sm"
            value={query}
            className={styles.sessionSearchInput}
            placeholder={t('sidebar.sessionSearchPlaceholder')}
            aria-label={t('sidebar.sessionSearchAriaLabel')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        {showWarning ? (
          <div className={styles.sessionSearchStatus}>
            <Text>{t('sidebar.sessionSearchVectorFallback')}</Text>
          </div>
        ) : null}

        <ScrollArea className={styles.sessionSearchResults}>
          {mode === 'searching' ? (
            <div className={styles.sessionSearchEmpty}>
              <Text>{t('sidebar.sessionSearchSearching')}</Text>
            </div>
          ) : showGroupedResults && groupedResults.isEmpty ? (
            <div className={styles.sessionSearchEmpty}>
              <Text>{t('sidebar.sessionSearchNoResults')}</Text>
            </div>
          ) : showLocalResults && localResults.isEmpty ? (
            <div className={styles.sessionSearchEmpty}>
              <Text>{t('sidebar.sessionSearchNoResults')}</Text>
            </div>
          ) : showGroupedResults ? (
            <ul className={styles.sessionSearchList}>
              {groupedResults.map((view) => {
                const session = view.session
                const active = view.group.sessionId === activeSessionId
                const createdAt = formatSessionSearchTime(locale, view.group.createdAt)
                const updatedAt = formatSessionSearchTime(locale, view.group.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li key={view.group.sessionId} className={styles.sessionSearchListItem}>
                    <Button
                      variant="ghost"
                      className={cx(
                        'sessionSearchResult',
                        active && 'sessionSearchResultActive'
                      )}
                      onClick={() => handleSelectGroup(view)}
                    >
                      <span
                        className={cx(
                          'sessionDot',
                          session?.isStreaming && 'sessionDotRunning'
                        )}
                      />
                      <span className={styles.sessionSearchResultContent}>
                        <span className={styles.sessionSearchResultBody}>
                          <span className={styles.sessionSearchTitleRow}>
                            <Text className={styles.sessionSearchResultTitle} truncate>
                              {view.title}
                            </Text>
                            {view.group.kind === 'dev' && (
                              <span className={styles.sessionSearchKindBadge}>
                                {devKindLabel}
                              </span>
                            )}
                          </span>
                          <span className={styles.sessionSearchTimeRow}>
                            <span className={styles.sessionSearchTimeText}>{timeRange}</span>
                          </span>
                          {!view.group.matches.isEmpty ? (
                            <ul className={styles.sessionSearchMatches}>
                              {view.group.matches.map((match) => (
                                <li
                                  key={`${match.messageId}:${match.messageIndex}`}
                                  className={styles.sessionSearchMatchItem}
                                >
                                  <Text className={styles.sessionSearchMatchSnippet}>
                                    {renderHighlightedSnippet(match.snippet, query)}
                                  </Text>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </span>
                      </span>
                    </Button>
                  </li>
                )
              })}
            </ul>
          ) : (
            <ul className={styles.sessionSearchList}>
              {localResults.map(({ session, title }) => {
                const active = session.id === activeSessionId
                const createdAt = formatSessionSearchTime(locale, session.createdAt)
                const updatedAt = formatSessionSearchTime(locale, session.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li key={session.id} className={styles.sessionSearchListItem}>
                    <Button
                      variant="ghost"
                      className={cx(
                        'sessionSearchResult',
                        active && 'sessionSearchResultActive'
                      )}
                      onClick={() => handleSelectSession(session)}
                    >
                      <span
                        className={cx('sessionDot', session.isStreaming && 'sessionDotRunning')}
                      />
                      <span className={styles.sessionSearchResultContent}>
                        <span className={styles.sessionSearchResultBody}>
                          <span className={styles.sessionSearchTitleRow}>
                            <Text className={styles.sessionSearchResultTitle} truncate>
                              {title}
                            </Text>
                            {session.kind === 'dev' && (
                              <span className={styles.sessionSearchKindBadge}>
                                {devKindLabel}
                              </span>
                            )}
                          </span>
                          <span className={styles.sessionSearchTimeRow}>
                            <span className={styles.sessionSearchTimeText}>{timeRange}</span>
                          </span>
                        </span>
                      </span>
                    </Button>
                  </li>
                )
              })}
            </ul>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
