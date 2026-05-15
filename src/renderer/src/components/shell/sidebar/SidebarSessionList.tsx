import { type ReactElement,useId } from 'react'

import { ScrollArea, Stack } from '@velaros/ui-foundation'

import { SidebarSessionHeader } from './SidebarSessionHeader'
import type { SidebarSessionListControl } from './sidebarSessionList.shared'
import { SidebarSessionRow } from './SidebarSessionRow'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarSessionListProps {
  control: SidebarSessionListControl
}

export function SidebarSessionList({ control }: SidebarSessionListProps): ReactElement {
  const {
    collapsed,
    sessions,
    newSessionKind,
    activeSessionId,
    isDeleteDisabled,
    deletingSessionId,
    state,
    actions,
  } = control

  const sessionsLabelId = useId()

  return (
    <>
      {!collapsed && (
        <SidebarSessionHeader
          mode={newSessionKind}
          sessionsLabelId={sessionsLabelId}
          onStartNewSession={actions.onStartNewSession}
        />
      )}

      <ScrollArea className={styles.body}>
        {!collapsed && (
          <Stack asChild gap="xs">
            <ul className={styles.sessionList} aria-labelledby={sessionsLabelId}>
              {sessions.map((session) => (
                <SidebarSessionRow
                  key={session.id}
                  control={{
                    session,
                    activeSessionId,
                    isDeleteDisabled,
                    deletingSessionId,
                    state,
                    actions,
                  }}
                />
              ))}
            </ul>
          </Stack>
        )}
      </ScrollArea>
    </>
  )
}
