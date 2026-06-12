import { type MouseEvent, type ReactElement } from 'react'
import { GearIcon } from '@phosphor-icons/react'
import { useNavigate } from 'react-router-dom'

import { ActionCardIconButton } from '@velaros/ui/product/layout/ActionCard'

export interface PermissionsSettingsActionButtonProps {
  label: string
  /** 嵌套在可点击容器内时阻止冒泡。 */
  stopPropagation?: boolean
}

/** 跳转权限设置页的建议卡操作按钮。 */
export function PermissionsSettingsActionButton({
  label,
  stopPropagation = false,
}: PermissionsSettingsActionButtonProps): ReactElement {
  const navigate = useNavigate()

  const handleClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (stopPropagation) event.stopPropagation()
    void navigate('/settings?tab=permissions')
  }

  return (
    <ActionCardIconButton label={label} onClick={handleClick}>
      <GearIcon size={15} weight="bold" />
    </ActionCardIconButton>
  )
}
