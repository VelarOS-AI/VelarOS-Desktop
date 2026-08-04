import type { ChatSuggestionItem } from '@velaros-ai/agent/protocol'
import { StyleUtils } from '@velaros-ai/ui'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import type { ReactElement, ReactNode } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'

import { EmptyState } from './EmptyState'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface ChatLandingPaneProps {
  sessionId: string
  workspaceSpace: WorkspaceSpaceKind
  workspaceVersion: number
  composer: ReactNode
  sideLayout?: 'default' | 'center' | 'centerDock'
  showWorkspaceControl?: boolean
  variant?: 'default' | 'side'
  workspaceControl?: Pick<
    WorkspaceSessionControlProps,
    | 'browserStartPageActive'
    | 'mode'
    | 'onCloseBrowserStartPage'
    | 'onOpenBrowserStartPage'
    | 'readOnly'
    | 'showAddButton'
    | 'variant'
  >
  suggestions?: ChatSuggestionItem[]
  onSelectSuggestion?: (id: string) => void
}

export function ChatLandingPane({
  sessionId,
  workspaceSpace,
  workspaceVersion,
  composer,
  sideLayout = 'default',
  showWorkspaceControl = true,
  variant = 'default',
  workspaceControl,
  suggestions,
  onSelectSuggestion,
}: ChatLandingPaneProps): ReactElement {
  const resolvedSideLayout =
    variant === 'side' && sideLayout === 'default' ? 'centerDock' : sideLayout
  const isSideDock = variant === 'side' && resolvedSideLayout === 'centerDock'
  const emptyState = (
    <EmptyState
      sessionId={sessionId}
      workspaceSpace={workspaceSpace}
      compact={variant === 'side'}
      refreshKey={workspaceVersion}
      showWorkspaceControl={showWorkspaceControl}
      workspaceControl={workspaceControl}
      suggestions={suggestions}
      onSelectSuggestion={onSelectSuggestion}
    />
  )

  return (
    <section className={cx('chatPane', variant === 'side' && 'chatPaneSide')}>
      <ScrollArea className={styles.landing}>
        <Stack
          className={cx(
            'landingInner',
            variant === 'side' && 'landingInnerSide',
            variant === 'side' && resolvedSideLayout === 'center' && 'landingInnerSideCentered',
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
