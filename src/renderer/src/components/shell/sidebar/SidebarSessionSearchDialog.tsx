import { type ReactElement, type ReactNode, useCallback, useRef } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'

import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { isBlank, isEmpty } from '@velaros-ai/velaros/core'

import { extractSearchTerms } from '@shared/searchText'
import { WorkspaceSpaceStatusIcon } from '@/components/business/workspace/WorkspaceSpaceStatusIcon'
import { type ChatSessionListItem } from '@/hooks/chat/runtime/hooks/useChat/index'
import {
  type SidebarSessionSearchGroupView,
  useSidebarSessionSearch,
} from '@/hooks/shell/useSidebarSessionSearch'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionSearchDialogProps {
  open: boolean
  sessions: ChatSessionListItem[]
  members: ChatSessionListItem[]
  activeSessionId: string
  activeMemberSessionId: string
  onOpenChange: (open: boolean) => void
  onNavigateChat: () => void
  onSelectSession: (folderId: string, memberSessionId: string) => void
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
  const terms = extractSearchTerms(query)
  if (isEmpty(terms) || isBlank(snippet)) return snippet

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
  members,
  activeSessionId,
  activeMemberSessionId,
  onOpenChange,
  onNavigateChat,
  onSelectSession,
}: SidebarSessionSearchDialogProps): ReactElement {
  const { locale, t } = useI18n()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const chatFallbackTitle = t('sidebar.newChat')
  const {
    query,
    setQuery,
    searching,
    error,
    retry,
    hasContentQuery,
    localResults,
    groupedResults,
  } = useSidebarSessionSearch({
    open,
    sessions,
    members,
    chatFallbackTitle,
  })

  const handleSelectSession = useCallback(
    (session: ChatSessionListItem): void => {
      onSelectSession(session.id, session.memberSessionId)
      onNavigateChat()
      onOpenChange(false)
    },
    [onNavigateChat, onOpenChange, onSelectSession]
  )

  const handleSelectGroup = useCallback(
    (view: SidebarSessionSearchGroupView): void => {
      if (!view.session) return
      onSelectSession(view.group.folderId, view.group.sessionId)
      onNavigateChat()
      onOpenChange(false)
    },
    [onNavigateChat, onOpenChange, onSelectSession]
  )

  const mode = searching ? 'searching' : error ? 'error' : hasContentQuery ? 'results' : 'browse'
  const showGroupedResults = mode === 'results'
  const showLocalResults = mode === 'browse'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={styles.sessionSearchDialog}
        data-tour-id="sidebar-session-search-panel"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          searchInputRef.current?.focus({ preventScroll: true })
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('sidebar.sessionSearchTitle')}</DialogTitle>
        </DialogHeader>

        <div className={styles.sessionSearchField}>
          <MagnifyingGlassIcon className={styles.sessionSearchFieldIcon} size={16} />
          <Input
            ref={searchInputRef}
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
          ) : mode === 'error' ? (
            <div className={styles.sessionSearchEmpty} role="alert">
              <Text>{t('sidebar.sessionSearchFailed')}</Text>
              <Text>{translateAppErrorMessage(locale, error)}</Text>
              <Button variant="ghost" onClick={retry}>
                {t('sidebar.sessionSearchRetry')}
              </Button>
            </div>
          ) : showGroupedResults && isEmpty(groupedResults) ? (
            <div className={styles.sessionSearchEmpty}>
              <Text>{t('sidebar.sessionSearchNoResults')}</Text>
            </div>
          ) : showLocalResults && isEmpty(localResults) ? (
            <div className={styles.sessionSearchEmpty}>
              <Text>{t('sidebar.sessionSearchNoResults')}</Text>
            </div>
          ) : showGroupedResults ? (
            <ul className={styles.sessionSearchList}>
              {groupedResults.map((view) => {
                const session = view.session
                const active =
                  view.group.folderId === activeSessionId &&
                  view.group.sessionId === activeMemberSessionId
                const createdAt = formatSessionSearchTime(locale, view.group.createdAt)
                const updatedAt = formatSessionSearchTime(locale, view.group.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li key={view.group.sessionId} className={styles.sessionSearchListItem}>
                    <Button
                      variant="ghost"
                      aria-current={active ? 'true' : undefined}
                      disabled={!session}
                      className={cx('sessionSearchResult', active && 'sessionSearchResultActive')}
                      onClick={() => handleSelectGroup(view)}
                    >
                      {session && (
                        <WorkspaceSpaceStatusIcon
                          space={session.workspaceSpace}
                          running={session.isStreaming}
                        />
                      )}
                      <span className={styles.sessionSearchResultContent}>
                        <span className={styles.sessionSearchResultBody}>
                          <span className={styles.sessionSearchTitleRow}>
                            <Text className={styles.sessionSearchResultTitle} truncate>
                              {view.title}
                            </Text>
                          </span>
                          <span className={styles.sessionSearchTimeRow}>
                            <span className={styles.sessionSearchTimeText}>{timeRange}</span>
                          </span>
                          {!isEmpty(view.group.matches) && (
                            <ul className={styles.sessionSearchMatches}>
                              {view.group.matches.map((match) => (
                                <li
                                  key={[match.messageId, match.messageIndex].join(':')}
                                  className={styles.sessionSearchMatchItem}
                                >
                                  <Text className={styles.sessionSearchMatchSnippet}>
                                    {renderHighlightedSnippet(match.snippet, query)}
                                  </Text>
                                </li>
                              ))}
                            </ul>
                          )}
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
                  session.memberSessionId === activeMemberSessionId
                const createdAt = formatSessionSearchTime(locale, session.createdAt)
                const updatedAt = formatSessionSearchTime(locale, session.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li key={session.itemId} className={styles.sessionSearchListItem}>
                    <Button
                      variant="ghost"
                      className={cx('sessionSearchResult', active && 'sessionSearchResultActive')}
                      onClick={() => handleSelectSession(session)}
                    >
                      <WorkspaceSpaceStatusIcon
                        space={session.workspaceSpace}
                        running={session.isStreaming}
                      />
                      <span className={styles.sessionSearchResultContent}>
                        <span className={styles.sessionSearchResultBody}>
                          <span className={styles.sessionSearchTitleRow}>
                            <Text className={styles.sessionSearchResultTitle} truncate>
                              {title}
                            </Text>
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
