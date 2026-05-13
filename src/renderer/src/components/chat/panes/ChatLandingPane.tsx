import type { ReactElement, ReactNode } from 'react'
import type { WorkspaceSessionControlProps } from '@components/business'
import { ScrollArea, Stack } from '@velaros/ui-foundation'
import { EmptyState } from './EmptyState'
import { StyleUtils } from '@utils/style/style.utils'
import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface ChatLandingPaneProps {
  sessionId: string
  workspaceVersion: number
  composer: ReactNode
  variant?: 'default' | 'side'
  workspaceControl?: Pick<
    WorkspaceSessionControlProps,
    'mode' | 'readOnly' | 'showAddButton' | 'variant'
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
    <section className={cx('chatPane', variant === 'side' && 'chatPaneSide')}>
      <ScrollArea className={styles.landing}>
        <Stack
          className={cx('landingInner', variant === 'side' && 'landingInnerSide')}
          align="center"
        >
          <EmptyState
            sessionId={sessionId}
            refreshKey={workspaceVersion}
            workspaceControl={workspaceControl}
          />
          <div
            className={cx('landingInputWrapper', variant === 'side' && 'landingInputWrapperSide')}
          >
            {composer}
          </div>
        </Stack>
      </ScrollArea>
    </section>
  )
}
