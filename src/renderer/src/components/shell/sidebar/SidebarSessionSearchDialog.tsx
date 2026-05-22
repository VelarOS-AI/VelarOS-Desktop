import { type ReactElement, useCallback, useEffect, useMemo, useState } from 'react'
import { MagnifyingGlassIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Input,
  ScrollArea,
  Text,
} from '@velaros/ui-foundation'

import type { ChatSession } from '@hooks/chat'
import { useI18n } from '@/i18n'

import { getSidebarSessionDisplayTitle } from './sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionSearchDialogProps {
  open: boolean
  sessions: ChatSession[]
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

function normalizeSessionSearchText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function formatSessionSearchTime(locale: string, timestamp: number): string {
  return new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestamp))
}

export function SidebarSessionSearchDialog({
  open,
  sessions,
  activeSessionId,
  onOpenChange,
  onNavigateChat,
  onNavigateDev,
  onSelectSession,
}: SidebarSessionSearchDialogProps): ReactElement {
  const { locale, t } = useI18n()
  const [query, setQuery] = useState('')
  const chatFallbackTitle = t('sidebar.newChat')
  const devFallbackTitle = t('sidebar.newDevSession')
  const chatKindLabel = t('common.chat')
  const devKindLabel = t('sidebar.devSessionBadge')
  const normalizedQuery = useMemo(() => normalizeSessionSearchText(query), [query])

  const results = useMemo<SidebarSessionSearchResult[]>(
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

  useEffect(() => {
    if (!open) {
      setQuery('')
    }
  }, [open])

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
          {results.isEmpty ? (
            <div className={styles.sessionSearchEmpty}>
              <Text>{t('sidebar.sessionSearchNoResults')}</Text>
            </div>
          ) : (
            <ul className={styles.sessionSearchList}>
              {results.map(({ session, title }) => {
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
