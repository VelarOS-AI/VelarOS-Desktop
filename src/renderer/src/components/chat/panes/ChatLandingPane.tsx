import type { ChatSuggestionItem } from '@velaros/ipc/protocol'
import type { ReactElement, ReactNode } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { ScrollArea } from '@velaros-ai/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { EmptyState } from './EmptyState'

import styles from '@/styles/components/chat/ChatWindow.module.css'

const cx = StyleUtils.bindCx(styles)

interface ChatLandingPaneProps {
  workspaceSpace: WorkspaceSpaceKind
  composer: ReactNode
  sideLayout?: 'default' | 'center' | 'centerDock'
  variant?: 'default' | 'side'
  suggestions?: ChatSuggestionItem[]
  onSelectSuggestion?: (id: string) => void
}

export function ChatLandingPane({
  workspaceSpace,
  composer,
  sideLayout = 'default',
  variant = 'default',
  suggestions,
  onSelectSuggestion,
}: ChatLandingPaneProps): ReactElement {
  const resolvedSideLayout =
    variant === 'side' && sideLayout === 'default' ? 'centerDock' : sideLayout
  const isSideDock = variant === 'side' && resolvedSideLayout === 'centerDock'
  const emptyState = (
    <EmptyState
      workspaceSpace={workspaceSpace}
      compact={variant === 'side'}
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
