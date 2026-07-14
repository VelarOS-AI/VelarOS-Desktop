import { type ReactElement } from 'react'
import {
  DesktopIcon,
  FolderOpenIcon,
  GlobeIcon,
  type Icon,
  type IconWeight,
} from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

/**
 * 工作区分类图标的单一来源，与 workspaceSpaceDescriptors 配对；
 * 接入新工作区分类时在这里补一项即可。
 */
const WORKSPACE_SPACE_ICONS: Readonly<Record<WorkspaceSpaceKind, Icon>> = {
  [WorkspaceSpaceKind.System]: DesktopIcon,
  [WorkspaceSpaceKind.Project]: FolderOpenIcon,
  [WorkspaceSpaceKind.Browser]: GlobeIcon,
}

interface WorkspaceSpaceIconProps {
  space: WorkspaceSpaceKind
  size?: number
  weight?: IconWeight
}

export function WorkspaceSpaceIcon({
  space,
  size = 13,
  weight,
}: WorkspaceSpaceIconProps): ReactElement {
  const IconComponent = WORKSPACE_SPACE_ICONS[space]
  return <IconComponent size={size} weight={weight} />
}
