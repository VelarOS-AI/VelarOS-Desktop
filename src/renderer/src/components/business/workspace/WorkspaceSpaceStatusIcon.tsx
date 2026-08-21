import { type ReactElement } from 'react'
import {
  WorkspaceSpaceStatusIcon as UiWorkspaceSpaceStatusIcon,
  type WorkspaceSpaceStatusTone,
} from '@velaros-ai/ui'

import type { AgentEngineId } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@components/brand'

import { renderAgentEngineBrandIcon } from './workspaceSpaceBrandIcons'

interface WorkspaceSpaceStatusIconProps {
  space: WorkspaceSpaceKind
  running?: boolean
  tone?: WorkspaceSpaceStatusTone
  /** 这条会话绑的外部执行体（engine 空间才有）：给得出就画它的真 logo，缺席回落通用机器人。 */
  engineId?: Nullable<AgentEngineId>
}

/**
 * 应用侧绑定层：把空间查成 descriptor 声明的图标语义名递给通用 `@velaros-ai/ui`
 * `WorkspaceSpaceStatusIcon`（工作区图标 + 执行态色调），并注入宿主品牌图标
 * `ChromeBrowserIcon`（browser 图标名）与执行体 logo（agent 图标名），供侧边栏行 /
 * 定时任务列表等复用。
 */
export function WorkspaceSpaceStatusIcon({
  space,
  engineId,
  ...rest
}: WorkspaceSpaceStatusIconProps): ReactElement {
  return (
    <UiWorkspaceSpaceStatusIcon
      {...rest}
      iconName={getSpaceDescriptor(space).iconName}
      renderBrowserIcon={({ size: iconSize }) => <ChromeBrowserIcon size={iconSize} />}
      renderAgentIcon={renderAgentEngineBrandIcon(engineId)}
    />
  )
}
