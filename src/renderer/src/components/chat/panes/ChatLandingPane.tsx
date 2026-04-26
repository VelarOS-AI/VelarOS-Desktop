import type { ReactElement, ReactNode } from 'react'
import { ScrollArea, Stack } from '@/components/ui'
import { EmptyState } from './EmptyState'
import styles from '@/styles/ChatWindow.module.css'

interface ChatLandingPaneProps {
  sessionId: string
  workspaceVersion: number
  composer: ReactNode
}

export function ChatLandingPane({
  sessionId,
  workspaceVersion,
  composer,
}: ChatLandingPaneProps): ReactElement {
  return (
    <div className={styles.chatPane}>
      <ScrollArea className={styles.landing}>
        <Stack className={styles.landingInner} align="center">
          <EmptyState
            sessionId={sessionId}
            refreshKey={workspaceVersion}
          />
          <div className={styles.landingInputWrapper}>
            {composer}
          </div>
        </Stack>
      </ScrollArea>
    </div>
  )
}
