import type { ReactElement } from 'react'

import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { VelarSailMark } from '@components/brand'
import { WorkspaceSessionControl } from '@components/business/workspace/WorkspaceSessionControl'
import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'

import styles from '@/styles/components/chat/panes/EmptyState.module.css'

interface EmptyStateProps {
  sessionId: string
  refreshKey?: number
  showWorkspaceControl?: boolean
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
}

export const EmptyState = ({
  sessionId,
  refreshKey,
  showWorkspaceControl = true,
  workspaceControl,
}: EmptyStateProps): ReactElement => (
  <Stack className={styles.root} align="center" gap="lg">
    <VelarSailMark
      className={styles.brandMark}
      motion="steady"
      size="large"
      windLineMotion="slide"
    />
    {showWorkspaceControl ? (
      <WorkspaceSessionControl
        sessionId={sessionId}
        refreshKey={refreshKey}
        mode={workspaceControl?.mode ?? 'default'}
        browserStartPageActive={workspaceControl?.browserStartPageActive}
        onCloseBrowserStartPage={workspaceControl?.onCloseBrowserStartPage}
        onOpenBrowserStartPage={workspaceControl?.onOpenBrowserStartPage}
        readOnly={workspaceControl?.readOnly}
        showAddButton={workspaceControl?.showAddButton}
        variant={workspaceControl?.variant}
      />
    ) : null}
  </Stack>
)
