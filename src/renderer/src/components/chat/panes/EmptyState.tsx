import React from 'react'
import { VelarSailMark } from '@/components/brand'
import { WorkspaceSessionControl } from '@/components/chat/workspace/WorkspaceSessionControl'
import { Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import type { WorkspaceSessionControlProps } from '../workspace/workspaceSessionControl.shared'
import styles from '@/styles/EmptyState.module.css'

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
}: EmptyStateProps): React.ReactElement => {
  const { t } = useI18n()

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
