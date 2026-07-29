import { type ReactElement } from 'react'
import { type IconWeight } from '@phosphor-icons/react'
import { WorkspaceSpaceIcon as UiWorkspaceSpaceIcon } from '@velaros-ai/ui'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@components/brand'

interface WorkspaceSpaceIconProps {
  space: WorkspaceSpaceKind
  size?: number
  weight?: IconWeight
}

/**
 * 应用侧绑定层：把空间查成 descriptor 声明的图标语义名递给通用 `@velaros-ai/ui`
 * `WorkspaceSpaceIcon`（组件库不认识空间枚举，图标名是唯一声明轴），并注入宿主品牌图标
 * `ChromeBrowserIcon`（组件库不承载具体产品品牌资产，browser 图标名经此端口提供）。
 */
export function WorkspaceSpaceIcon({
  space,
  size,
  weight,
}: WorkspaceSpaceIconProps): ReactElement {
  return (
    <UiWorkspaceSpaceIcon
      iconName={getSpaceDescriptor(space).iconName}
      size={size}
      weight={weight}
      renderBrowserIcon={({ size: iconSize }) => <ChromeBrowserIcon size={iconSize} />}
    />
  )
}
