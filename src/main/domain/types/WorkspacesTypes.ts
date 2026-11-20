import type { BrowserSiteContext } from '@velaros-ai/capabilities/browser/contracts'

/**
 * 会话资源状态：已绑定项目与当前文件视图。
 */
export interface WorkspaceSessionState {
  /** 用户显式添加的项目根目录。 */
  roots: string[]
  /** 当前文件视图的项目根，不影响执行目录。 */
  activeRoot: Nullable<string>
}

export interface WorkspaceRootServiceOptions {
  onSessionDeleted?: (sessionId: string) => void
  /** 会话当前进的浏览器站点，放进空间概览；不给就一律没有站点。 */
  browserSite?: (sessionId: string) => Nullable<BrowserSiteContext>

  directories: {
    recentProjectsPath: string
    sessionPath(sessionId: string): string
    scratchPath(sessionId: string): string
  }
}

export interface WorkspaceRootAddOptions {
  activate?: boolean
}

interface ProjectRootsChangedEvent {
  sessionIds: string[]
}

export type ProjectRootsListener = (event: ProjectRootsChangedEvent) => void
