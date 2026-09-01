import { ChatCircleDotsIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import type { ReactElement } from 'react'

import { useI18n } from '@/i18n'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'

import {
  selectRemoteSession,
  useSelectedRemoteSessionId,
} from '../features/chat/remote-session/remoteSessionSelectionStore'
import { useExternalAgentRemoteSessions } from '../features/chat/remote-session/useExternalAgentRemoteSessions'

import styles from '@/styles/components/shell/Sidebar.module.css'

export function SidebarRemoteSessions({
  onNavigateChat,
}: {
  onNavigateChat: () => void
}): Nullable<ReactElement> {
  const { t } = useI18n()
  const plugins = useAppResourcePluginAvailabilitySnapshot()
  const sessions = useExternalAgentRemoteSessions().filter((session) => session.phase === 'running')
  const selectedSessionId = useSelectedRemoteSessionId()
  if (!plugins.availableIds.has('chatgpt') || isEmpty(sessions)) return null

  return (
    <section className={styles.remoteSessionSection} aria-label={t('sidebar.remoteSessions')}>
      <div className={styles.remoteSessionHeader}>{t('sidebar.remoteSessions')}</div>
      <ul className={styles.remoteSessionList}>
        {sessions.map((session) => (
          <li key={session.id}>
            <button
              type="button"
              className={styles.remoteSessionRow}
              data-active={selectedSessionId === session.id}
              title={session.title}
              onClick={() => {
                selectRemoteSession(session.id)
                onNavigateChat()
              }}
            >
              <ChatCircleDotsIcon className={styles.remoteSessionIcon} />
              <span className={styles.remoteSessionTitle}>{session.title}</span>
              <SpinnerGapIcon className={styles.remoteSessionSpinner} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
