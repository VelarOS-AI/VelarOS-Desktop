import type { ReactElement } from 'react'
import { VelarSailMark } from '@components/brand'
import { WorkspaceSessionControl, type WorkspaceSessionControlProps } from '@components/business'
import { Stack } from '@velaros/ui-foundation'
import styles from '@/styles/components/chat/panes/EmptyState.module.css'

interface EmptyStateProps {
  sessionId: string
  refreshKey?: number
  workspaceControl?: Pick<
    WorkspaceSessionControlProps,
    'mode' | 'readOnly' | 'showAddButton' | 'variant'
  >
}

export const EmptyState = ({
  sessionId,
  refreshKey,
  workspaceControl,
}: EmptyStateProps): ReactElement => {
  return (
    <Stack className={styles.root} align="center" gap="lg">
      <VelarSailMark className={styles.brandMark} motion="steady" size="small" />
      <WorkspaceSessionControl
        sessionId={sessionId}
        refreshKey={refreshKey}
        mode={workspaceControl?.mode ?? 'add-only'}
        readOnly={workspaceControl?.readOnly}
        showAddButton={workspaceControl?.showAddButton}
        variant={workspaceControl?.variant}
      />
    </Stack>
  )
}
