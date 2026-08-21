import { type ReactElement } from 'react'

import type { AgentEngineId } from '@velaros/ipc'

import { AgentEngineBrandIcon, hasAgentEngineBrandIcon } from '@components/brand'

/**
 * `renderAgentIcon` 端口的宿主实现：**绑了认得出的执行体才给**，否则整格缺席（组件库据此回落
 * 通用机器人图形）。
 *
 * 两个绑定层（`WorkspaceSpaceIcon` / `WorkspaceSpaceStatusIcon`）共用这一份，不各写一遍——
 * 两处对「这条会话该画谁的 logo」必须是同一个答案。
 */
export function renderAgentEngineBrandIcon(
  engineId: LooseOptional<Nullable<AgentEngineId>>
): ((props: { size: number }) => ReactElement) | undefined {
  if (!engineId || !hasAgentEngineBrandIcon(engineId)) return undefined
  return ({ size }) => <AgentEngineBrandIcon engineId={engineId} size={size} />
}
