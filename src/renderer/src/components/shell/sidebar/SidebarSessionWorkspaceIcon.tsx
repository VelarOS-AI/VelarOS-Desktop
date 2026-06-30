import { type ReactElement } from 'react'
import { DesktopIcon, FolderOpenIcon, GlobeIcon } from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionWorkspaceIconProps {
  space: WorkspaceSpaceKind
  running?: boolean
}

function renderWorkspaceSpaceIcon(space: WorkspaceSpaceKind): ReactElement {
  switch (space) {
    case WorkspaceSpaceKind.Project:
      return <FolderOpenIcon size={13} weight="bold" />
    case WorkspaceSpaceKind.Browser:
      return <GlobeIcon size={13} weight="bold" />
    default:
      return <DesktopIcon size={13} weight="bold" />
  }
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
      {renderWorkspaceSpaceIcon(space)}
    </span>
  )
}
