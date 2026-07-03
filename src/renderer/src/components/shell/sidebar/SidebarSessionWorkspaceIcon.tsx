import { type ReactElement } from 'react'

import { type WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionWorkspaceIconProps {
  space: WorkspaceSpaceKind
  running?: boolean
}

export function SidebarSessionWorkspaceIcon({
  space,
  running = false,
}: SidebarSessionWorkspaceIconProps): ReactElement {
  return (
    <span
      className={cx('sessionWorkspaceIcon', running && 'sessionWorkspaceIconRunning')}
      aria-hidden="true"
    >
      <WorkspaceSpaceIcon space={space} size={11} weight="bold" />
    </span>
  )
}
