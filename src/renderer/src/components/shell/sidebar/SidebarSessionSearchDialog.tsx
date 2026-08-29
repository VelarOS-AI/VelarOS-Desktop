import { type ReactElement, type ReactNode, useCallback, useRef } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { extractSessionSearchTerms } from '@velaros-ai/agent/chat'
import { isBlank, isEmpty } from '@velaros-ai/core'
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

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { WorkspaceSpaceStatusIcon } from '@components/business/workspace'
import type { ChatSessionListItem } from '@hooks/chat'
import {
  type SidebarSessionSearchGroupView,
  useSidebarSessionSearch,
} from '@hooks/shell/useSidebarSessionSearch'
import type { PageSessionKind } from '@/config/pages.config'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionSearchDialogProps {
  open: boolean
  sessions: ChatSessionListItem[]
  sessionKind: PageSessionKind
  activeSessionId: string
  activeMemberSessionId: string
  onOpenChange: (open: boolean) => void
  onNavigateChat: () => void
  onSelectSession: (sessionId: string, memberSessionId?: LooseOptional<string>) => void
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
  sessionKind,
  activeSessionId,
  activeMemberSessionId,
  onOpenChange,
  onNavigateChat,
  onSelectSession,
}: SidebarSessionSearchDialogProps): ReactElement {
  const { locale, t } = useI18n()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const chatFallbackTitle = t('sidebar.newChat')
  const chatKindLabel = t('common.chat')
  const { query, setQuery, searching, hasContentQuery, localResults, groupedResults } =
    useSidebarSessionSearch({
      open,
      sessions,
      sessionKind,
      chatFallbackTitle,
      chatKindLabel,
    })

  const handleSelectSession = useCallback(
    (session: ChatSessionListItem, memberSessionId?: LooseOptional<string>): void => {
      onSelectSession(session.id, memberSessionId ?? session.memberSessionId)
      onNavigateChat()
      onOpenChange(false)
    },
    [onNavigateChat, onOpenChange, onSelectSession]
  )

  const handleSelectGroup = useCallback(
    (view: SidebarSessionSearchGroupView): void => {
      if (view.session) {
        handleSelectSession(view.session)
        return
      }

      onSelectSession(view.group.folderId, view.group.sessionId)
      onNavigateChat()
      onOpenChange(false)
    },
    [handleSelectSession, onNavigateChat, onOpenChange, onSelectSession]
  )

  // 三种互斥状态：浏览（空查询）/ 搜索中 / 已出结果，避免“搜索中”与列表同时呈现。
  const mode: 'browse' | 'searching' | 'results' = searching
    ? 'searching'
    : hasContentQuery || !isEmpty(groupedResults)
      ? 'results'
      : 'browse'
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
                const active = session
                  ? session.id === activeSessionId &&
                    session.memberSessionId === activeMemberSessionId
                  : view.group.folderId === activeSessionId &&
                    view.group.sessionId === activeMemberSessionId
                const createdAt = formatSessionSearchTime(locale, view.group.createdAt)
                const updatedAt = formatSessionSearchTime(locale, view.group.updatedAt)
                const timeRange = `${createdAt} - ${updatedAt}`

                return (
                  <li key={view.group.sessionId} className={styles.sessionSearchListItem}>
                    <Button
                      variant="ghost"
                      className={cx('sessionSearchResult', active && 'sessionSearchResultActive')}
                      onClick={() => handleSelectGroup(view)}
                    >
                      <WorkspaceSpaceStatusIcon
                        space={session?.workspaceSpace ?? WorkspaceSpaceKind.Project}
                        engineId={session?.engineId}
                        running={!!session?.isStreaming}
                      />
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
                        engineId={session.engineId}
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
