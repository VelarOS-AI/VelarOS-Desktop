import { type ReactElement } from 'react'

import { type WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { StyleUtils } from '@utils/style/style.utils'

import styles from '@/styles/components/shell/Sidebar.module.css'

const cx = StyleUtils.bindCx(styles)

interface SidebarSessionWorkspaceIconProps {
  space: WorkspaceSpaceKind
  running?: boolean
  tone?: 'default' | 'running' | 'paused'
}

export function SidebarSessionWorkspaceIcon({
  space,
  running = false,
  tone = running ? 'running' : 'default',
}: SidebarSessionWorkspaceIconProps): ReactElement {
  return (
    <span
      className={cx(
        'sessionWorkspaceIcon',
        tone === 'running' && 'sessionWorkspaceIconRunning',
        tone === 'paused' && 'sessionWorkspaceIconPaused'
      )}
      aria-hidden="true"
    >
      <WorkspaceSpaceIcon space={space} size={11} weight="bold" />
    </span>
  )
}
