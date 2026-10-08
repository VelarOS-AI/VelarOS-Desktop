import { type ReactElement } from 'react'

import {
  WorkspaceSpaceStatusIcon as UiWorkspaceSpaceStatusIcon,
  type WorkspaceSpaceStatusTone,
} from '@velaros-ai/ui'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@/components/ChromeBrowserIcon'

interface WorkspaceSpaceStatusIconProps {
  space: WorkspaceSpaceKind
  running?: boolean
  tone?: WorkspaceSpaceStatusTone
}

/**
 * 应用侧绑定层：把空间查成 descriptor 声明的图标语义名递给通用 `@velaros-ai/ui`
 * `WorkspaceSpaceStatusIcon`（工作区图标 + 执行态色调），并注入宿主品牌图标
 * `ChromeBrowserIcon`（browser 图标名），供侧边栏行等复用。
 */
export function WorkspaceSpaceStatusIcon({
  space,
  ...rest
}: WorkspaceSpaceStatusIconProps): ReactElement {
  return (
    <UiWorkspaceSpaceStatusIcon
      {...rest}
      iconName={getSpaceDescriptor(space).iconName}
      renderBrowserIcon={({ size: iconSize }) => <ChromeBrowserIcon size={iconSize} />}
    />
  )
}
