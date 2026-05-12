import type { ReactElement, ReactNode } from 'react'
import type { WorkspaceSessionControlProps } from '@/components/business'
import { ScrollArea, Stack } from '@/components/ui'
import { EmptyState } from './EmptyState'
import styles from '@/styles/components/chat/ChatWindow.module.css'

interface ChatLandingPaneProps {
  sessionId: string
  workspaceVersion: number
  composer: ReactNode
  variant?: 'default' | 'side'
  workspaceControl?: Pick<
    WorkspaceSessionControlProps,
    'mode' | 'readOnly' | 'showAddButton' | 'variant' | 'blockLayout'
  >
}

export function ChatLandingPane({
  sessionId,
  workspaceVersion,
  composer,
  variant = 'default',
  workspaceControl,
}: ChatLandingPaneProps): ReactElement {
  return (
    <div className={`${styles.chatPane} ${variant === 'side' ? styles.chatPaneSide : ''}`.trim()}>
      <ScrollArea className={styles.landing}>
        <Stack
          className={`${styles.landingInner} ${
            variant === 'side' ? styles.landingInnerSide : ''
          }`.trim()}
          align="center"
        >
          <EmptyState
            sessionId={sessionId}
            refreshKey={workspaceVersion}
            workspaceControl={workspaceControl}
          />
          <div
            className={`${styles.landingInputWrapper} ${
              variant === 'side' ? styles.landingInputWrapperSide : ''
            }`.trim()}
          >
            {composer}
          </div>
        </Stack>
      </ScrollArea>
    </div>
  )
}
