import type { ReactElement, ReactNode } from 'react'

import { StyleUtils } from '@velaros-ai/ui/lib/styleUtils'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import styles from '@/styles/components/settings/SettingsDetailDialog.module.css'

const cx = StyleUtils.bindCx(styles)

interface SettingsDetailDialogProps {
  icon: ReactElement
  title: string
  metadata: ReactNode
  children: ReactNode
  onClose(): void
}

export function SettingsDetailDialog({
  icon,
  title,
  metadata,
  children,
  onClose,
}: SettingsDetailDialogProps): ReactElement {
  return (
    <SettingsPanelDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={
        <span className={cx('heading')}>
          {icon}
          <span>{title}</span>
        </span>
      }
      description={<span className={cx('metadata')}>{metadata}</span>}
      className={cx('dialog')}
      bodyClassName={cx('body')}
      size="lg"
      chroming="soft"
    >
      {children}
    </SettingsPanelDialog>
  )
}
