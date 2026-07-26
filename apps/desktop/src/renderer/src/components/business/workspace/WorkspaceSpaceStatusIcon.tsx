import { type ReactElement } from 'react'
import {
  WorkspaceSpaceStatusIcon as UiWorkspaceSpaceStatusIcon,
  type WorkspaceSpaceStatusTone,
} from '@velaros-ai/ui'

import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@components/brand'

interface WorkspaceSpaceStatusIconProps {
  space: WorkspaceSpaceKind
  running?: boolean
  tone?: WorkspaceSpaceStatusTone
}

/**
 * 应用侧品牌端口绑定：向通用 `@velaros-ai/ui` `WorkspaceSpaceStatusIcon`（工作区图标 + 执行态色调）
 * 注入宿主品牌图标 `ChromeBrowserIcon`（browser 分类），供侧边栏行 / 定时任务列表等复用。
 */
export function WorkspaceSpaceStatusIcon(props: WorkspaceSpaceStatusIconProps): ReactElement {
  return (
    <UiWorkspaceSpaceStatusIcon
      {...props}
      renderBrowserIcon={({ size: iconSize }) => <ChromeBrowserIcon size={iconSize} />}
    />
  )
}
