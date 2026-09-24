/**
 * 工作区状态 — 同步层（renderer 内跨组件通知 + overview → 持久化）
 *
 * 在「主进程已是真源」的前提下，把最新 overview 投影回 localStorage，并通过 CustomEvent
 * 让 UI 与其它 hook 订阅同一事实；不包含与主进程对齐的 IPC 逻辑。
 */
import type { BrowserNavigationHistoryRestore } from '@velaros-ai/velaros/browser/contracts'

import type { DesktopSpaceOverview } from '@velaros/ipc'

import type { PersistedSessionWorkspace } from './persistedWorkspace'
import {
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from './persistedWorkspace'

export const SESSION_WORKSPACE_CHANGED_EVENT = 'velaros:session-workspace-changed'

export interface SessionWorkspaceChangedEventDetail {
  sessionId: string
  overview: DesktopSpaceOverview
}

export function persistSessionWorkspaceOverview(
  sessionId: string,
  overview: DesktopSpaceOverview,
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
): PersistedSessionWorkspace {
  const previous = loadPersistedSessionWorkspace(sessionId)
  const workspace = toPersistedSessionWorkspace(overview, previous, navigationHistory)
  const workspaceChanged = JSON.stringify(previous) !== JSON.stringify(workspace)
  persistSessionWorkspace(sessionId, workspace)
  if (workspaceChanged) {
    notifySessionWorkspaceChanged(sessionId, overview)
  }
  return workspace
}

export function subscribeSessionWorkspaceChanged(
  listener: (detail: SessionWorkspaceChangedEventDetail) => void
): () => void {
  const handler = (event: Event): void => {
    listener((event as CustomEvent<SessionWorkspaceChangedEventDetail>).detail)
  }

  window.addEventListener(SESSION_WORKSPACE_CHANGED_EVENT, handler)
  return () => window.removeEventListener(SESSION_WORKSPACE_CHANGED_EVENT, handler)
}

function notifySessionWorkspaceChanged(sessionId: string, overview: DesktopSpaceOverview): void {
  window.dispatchEvent(
    new CustomEvent<SessionWorkspaceChangedEventDetail>(SESSION_WORKSPACE_CHANGED_EVENT, {
      detail: {
        sessionId,
        overview,
      },
    })
  )
}
