/**
 * 工作区分类图标：把 `WorkspaceSpaceKind` 映射到固定图标，是工作区图标的单一来源，
 * 与 workspaceSpaceDescriptors 配对；接入新工作区分类时在这里补一项即可。
 *
 * variants（封闭枚举，全仓共用一套）：`space` = `WorkspaceSpaceKind`（system | project | browser）。
 * 品牌端口：browser 分类的品牌标识由宿主经 `renderBrowserIcon` 注入——本库不承载具体产品品牌资产。
 */
import { type ReactElement } from 'react'
import { DesktopIcon, FolderOpenIcon, type IconWeight } from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

export interface WorkspaceSpaceIconProps {
  space: WorkspaceSpaceKind
  size?: number
  weight?: IconWeight
  /** browser 分类的品牌图标注入点：由宿主提供，本库不直依产品品牌资产。 */
  renderBrowserIcon: (props: { size: number }) => ReactElement
}

export function WorkspaceSpaceIcon({
  space,
  size = 13,
  weight,
  renderBrowserIcon,
}: WorkspaceSpaceIconProps): ReactElement {
  switch (space) {
    case WorkspaceSpaceKind.System:
      return <DesktopIcon size={size} weight={weight} />
    case WorkspaceSpaceKind.Project:
      return <FolderOpenIcon size={size} weight={weight} />
    case WorkspaceSpaceKind.Browser:
      return renderBrowserIcon({ size })
  }
}
