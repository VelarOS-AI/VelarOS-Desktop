import { StyleUtils } from '@utils'
import type { ReactElement, ReactNode } from 'react'

import { ScrollArea, Stack } from '@velaros/ui-foundation'

import type { WorkspaceSessionControlProps } from '@components/business'

import { EmptyState } from './EmptyState'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface ChatLandingPaneProps {
  sessionId: string
  workspaceVersion: number
  composer: ReactNode
  sideLayout?: 'default' | 'center' | 'centerDock'
  showWorkspaceControl?: boolean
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
  sideLayout = 'default',
  showWorkspaceControl = true,
  variant = 'default',
  workspaceControl,
}: ChatLandingPaneProps): ReactElement {
  const isSideDock = variant === 'side' && sideLayout === 'centerDock'
  const emptyState = (
    <EmptyState
      sessionId={sessionId}
      refreshKey={workspaceVersion}
      showWorkspaceControl={showWorkspaceControl}
      workspaceControl={workspaceControl}
    />
  )

  return (
    <section className={cx('chatPane', variant === 'side' && 'chatPaneSide')}>
      <ScrollArea className={styles.landing}>
        <Stack
          className={cx(
            'landingInner',
            variant === 'side' && 'landingInnerSide',
            variant === 'side' && sideLayout === 'center' && 'landingInnerSideCentered',
            isSideDock && 'landingInnerSideDock'
          )}
          align="center"
        >
          {isSideDock ? (
            <div className={styles.landingEmptyStateDock}>{emptyState}</div>
          ) : (
            emptyState
          )}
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
