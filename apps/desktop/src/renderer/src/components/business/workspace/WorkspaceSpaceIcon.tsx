import { type ReactElement } from 'react'
import { type IconWeight } from '@phosphor-icons/react'
import { WorkspaceSpaceIcon as UiWorkspaceSpaceIcon } from '@velaros-ai/ui'

import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@components/brand'

interface WorkspaceSpaceIconProps {
  space: WorkspaceSpaceKind
  size?: number
  weight?: IconWeight
}

/**
 * 应用侧品牌端口绑定：向通用 `@velaros-ai/ui` `WorkspaceSpaceIcon` 注入宿主品牌图标
 * `ChromeBrowserIcon`（组件库不承载具体产品品牌资产，browser 分类图标经此端口提供）。
 */
export function WorkspaceSpaceIcon({
  space,
  size,
  weight,
}: WorkspaceSpaceIconProps): ReactElement {
  return (
    <UiWorkspaceSpaceIcon
      space={space}
      size={size}
      weight={weight}
      renderBrowserIcon={({ size: iconSize }) => <ChromeBrowserIcon size={iconSize} />}
    />
  )
}
