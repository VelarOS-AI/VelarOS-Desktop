import { type ReactElement } from 'react'
import {
  DesktopIcon,
  FolderOpenIcon,
  type IconWeight,
} from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { ChromeBrowserIcon } from '@components/brand'

/**
 * 工作区分类图标的单一来源，与 workspaceSpaceDescriptors 配对；
 * 接入新工作区分类时在这里补一项即可。
 */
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
  switch (space) {
    case WorkspaceSpaceKind.System:
      return <DesktopIcon size={size} weight={weight} />
    case WorkspaceSpaceKind.Project:
      return <FolderOpenIcon size={size} weight={weight} />
    case WorkspaceSpaceKind.Browser:
      return <ChromeBrowserIcon size={size} />
  }
}
