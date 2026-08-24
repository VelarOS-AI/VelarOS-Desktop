import type { SystemModOverview } from '@velaros/ipc'

import { isAgentModActiveInOverview } from '@/features/shell/contributions/useShellContributions'

import { WebAgentBridgeModId } from '../identity'

/** 网页桥所有 renderer 入口共享 Mod 运行态；不确定时 fail closed。 */
export function isWebAgentBridgeUiVisible(overview: LooseOptional<SystemModOverview>): boolean {
  return isAgentModActiveInOverview(overview, WebAgentBridgeModId)
}
