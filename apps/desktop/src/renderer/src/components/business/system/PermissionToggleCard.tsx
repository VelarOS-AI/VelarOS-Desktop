import { memo, type ReactElement } from 'react'

import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow } from '@velaros/ui/product/layout/Settings'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/business/system/PermissionToggleCard.module.css'

const cx = StyleUtils.bindCx(styles)

export interface PermissionToggleItem {
  id: string
  title: string
  description: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}

export interface PermissionToggleCardProps {
  className?: string
  items: PermissionToggleItem[]
}

function PermissionToggleCardImpl({ className, items }: PermissionToggleCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-permission-toggle-card
      className={StyleUtils.cn(cx("root"), className)}
    >
      {items.map((item) => (
        <SettingsRow key={item.id} title={item.title} description={item.description}>
          <Switch
            checked={item.checked}
            disabled={item.disabled}
            size="sm"
            onCheckedChange={item.onChange}
          />
        </SettingsRow>
      ))}
    </SettingsCard>
  )
}

export const PermissionToggleCard = memo(PermissionToggleCardImpl)
PermissionToggleCard.displayName = 'PermissionToggleCard'
