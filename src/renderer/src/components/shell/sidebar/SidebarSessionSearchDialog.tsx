import { type ReactElement, type ReactNode, useCallback } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'

import {
  extractSessionSearchTerms,
} from '@velaros/core/utils/sessionSearchText'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import type { ChatSessionListItem } from '@hooks/chat'
import { type SidebarSessionSearchGroupView, useSidebarSessionSearch } from '@hooks/shell/useSidebarSessionSearch'
import { StyleUtils } from '@utils/style/style.utils'
import type { PageSessionKind } from '@/config/pages.config'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionSearchDialogProps {
  open: boolean
  sessions: ChatSessionListItem[]
  sessionKind: PageSessionKind
  activeSessionId: string
  activeWorkspaceContextId: string
  onOpenChange: (open: boolean) => void
  onNavigateChat: () => void
  onNavigateDev: () => void
  onSelectSession: (sessionId: string, workspaceContextId?: LooseOptional<string>) => void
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
  const terms = extractSessionSearchTerms(query)
  if (terms.isEmpty || snippet.isBlank) return snippet

  const pattern = new RegExp(
    `(${terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi'
  )
  const parts = snippet.split(pattern)

  return parts.map((part, index) => {
    const highlighted = terms.includes(part.toLocaleLowerCase())
    if (!highlighted) return part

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
  activeWorkspaceContextId,
  onOpenChange,
  onNavigateChat,
  onNavigateDev,
  onSelectSession,
}: SidebarSessionSearchDialogProps): ReactElement {
  const { locale, t } = useI18n()
  const chatFallbackTitle = t('sidebar.newChat')
  const devFallbackTitle = t('sidebar.newDevSession')
  const chatKindLabel = t('common.chat')
  const devKindLabel = t('sidebar.devSessionBadge')
  const {
    query,
    setQuery,
    searching,
    hasContentQuery,
    localResults,
    groupedResults,
  } = useSidebarSessionSearch({
    open,
    sessions,
    sessionKind,
    chatFallbackTitle,
    devFallbackTitle,
    chatKindLabel,
    devKindLabel,
  })

  const handleSelectSession = useCallback(
    (session: ChatSessionListItem, workspaceContextId?: LooseOptional<string>): void => {
      onSelectSession(session.id, workspaceContextId ?? session.workspaceContextId)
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
      const workspaceContextId = view.group.matches[0]?.workspaceContextId
      if (view.session) {
        handleSelectSession(view.session, workspaceContextId)
        return
      }

      onSelectSession(view.group.sessionId, workspaceContextId)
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
                const workspaceContextId = view.group.matches[0]?.workspaceContextId
                const active =
                  view.group.sessionId === activeSessionId &&
                  (!workspaceContextId || workspaceContextId === activeWorkspaceContextId)
                const createdAt = formatSessionSearchTime(locale, view.group.createdAt)
                const updatedAt = formatSessionSearchTime(locale, view.group.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li
                    key={[view.group.sessionId, workspaceContextId ?? 'session'].join(':')}
                    className={styles.sessionSearchListItem}
                  >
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
                                  key={[
                                    match.workspaceContextId ?? 'session',
                                    match.messageId,
                                    match.messageIndex,
                                  ].join(':')}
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
                const active =
                  session.id === activeSessionId &&
                  session.workspaceContextId === activeWorkspaceContextId
                const createdAt = formatSessionSearchTime(locale, session.createdAt)
                const updatedAt = formatSessionSearchTime(locale, session.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li key={session.itemId} className={styles.sessionSearchListItem}>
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
