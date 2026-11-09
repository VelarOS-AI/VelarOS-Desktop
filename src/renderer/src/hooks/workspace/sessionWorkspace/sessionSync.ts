/**
 * 工作区状态：Main overview → 持久化投影。
 *
 * 在「主进程已是真源」的前提下，把最新 overview 投影回 localStorage。
 * 不另发 renderer 事实事件；当前界面由真实 Main 广播与有归属的读取回执更新。
 */
import type { DesktopSpaceOverview } from '@velaros/ipc'

import type { BrowserNavigationHistoryRestore } from '@velaros-ai/capabilities/browser/contracts'

import type { PersistedSessionWorkspace } from './persistedWorkspace'
import {
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from './persistedWorkspace'

export function persistSessionWorkspaceOverview(
  sessionId: string,
  overview: DesktopSpaceOverview,
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
): PersistedSessionWorkspace {
  const previous = loadPersistedSessionWorkspace(sessionId)
  const workspace = toPersistedSessionWorkspace(overview, previous, navigationHistory)
  persistSessionWorkspace(sessionId, workspace)
  return workspace
}
