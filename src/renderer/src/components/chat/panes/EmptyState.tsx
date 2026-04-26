import React from 'react'
import { Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import { WorkspaceSessionControl } from '@/components'
import styles from '@/styles/EmptyState.module.css'

interface EmptyStateProps {
  sessionId: string
  refreshKey?: number
}

export const EmptyState = ({
  sessionId,
  refreshKey,
}: EmptyStateProps): React.ReactElement => {
  const { t } = useI18n()

  return (
    <Stack className={styles.root} align="center" gap="lg">
      <div className={styles.iconMark}>{'>_'}</div>
      <h2 className={styles.title}>{t('chat.landingTitle')}</h2>
      <WorkspaceSessionControl
        sessionId={sessionId}
        refreshKey={refreshKey}
        mode="add-only"
      />
    </Stack>
  )
}
