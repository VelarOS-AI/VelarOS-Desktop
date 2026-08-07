import { type ReactElement } from 'react'
import { type IconWeight } from '@phosphor-icons/react'
import { WorkspaceSpaceIcon as UiWorkspaceSpaceIcon } from '@velaros-ai/ui'

import type { AgentEngineId } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChromeBrowserIcon } from '@components/brand'

import { renderAgentEngineBrandIcon } from './workspaceSpaceBrandIcons'

interface WorkspaceSpaceIconProps {
  space: WorkspaceSpaceKind
  size?: number
  weight?: IconWeight
  /** 这条会话绑的外部执行体（engine 空间才有）：给得出就画它的真 logo，缺席回落通用机器人。 */
  engineId?: Nullable<AgentEngineId>
}

/**
 * 应用侧绑定层：把空间查成 descriptor 声明的图标语义名递给通用 `@velaros-ai/ui`
 * `WorkspaceSpaceIcon`（组件库不认识空间枚举，图标名是唯一声明轴），并注入宿主品牌图标
 * `ChromeBrowserIcon` / 执行体 logo（组件库不承载具体产品品牌资产，两个图标名经端口提供）。
 */
export function WorkspaceSpaceIcon({
  space,
  size,
  weight,
  engineId,
}: WorkspaceSpaceIconProps): ReactElement {
  return (
    <UiWorkspaceSpaceIcon
      iconName={getSpaceDescriptor(space).iconName}
      size={size}
      weight={weight}
      renderBrowserIcon={({ size: iconSize }) => <ChromeBrowserIcon size={iconSize} />}
      renderAgentIcon={renderAgentEngineBrandIcon(engineId)}
    />
  )
}
