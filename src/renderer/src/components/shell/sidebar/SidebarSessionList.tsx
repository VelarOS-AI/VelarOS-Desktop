import type { ReactElement } from 'react'
import { List, ScrollArea, Stack } from '@/components/ui'
import { SidebarSessionHeader } from './SidebarSessionHeader'
import { SidebarSessionRow } from './SidebarSessionRow'
import type { SidebarSessionListControl } from './sidebarSessionList.shared'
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

  return (
    <>
      {!collapsed && (
        <SidebarSessionHeader
          mode={newSessionKind}
          onStartNewSession={actions.onStartNewSession}
        />
      )}

      <ScrollArea className={styles.body}>
        {!collapsed && (
          <Stack className={styles.sessionList} gap="xs">
            <List
              items={sessions}
              keyExtractor={(session) => session.id}
              wrapper="fragment"
              renderItem={(session) => (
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
              )}
            />
          </Stack>
        )}
      </ScrollArea>
    </>
  )
}
