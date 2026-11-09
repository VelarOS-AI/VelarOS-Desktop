import type { BrowserSiteContext } from '@velaros-ai/capabilities/browser/contracts'

/**
 * 成员会话的工作区状态：用户登记的项目根、当前活动根，以及成员固定的 scratch 目录。
 * 成员 scratch 目录由宿主注入，实际执行使用时才创建。
 */
export interface WorkspaceSessionState {
  /** 每个成员固定拥有的 scratch 执行根（<member>/workspace，system 空间执行根）。 */
  systemWorkspaceRoot: string
  /** 用户显式添加的项目根目录。 */
  roots: string[]
  /** 当前默认项目根，相对路径和命令从这里解析。 */
  activeRoot: Nullable<string>
}

export interface WorkspaceRootServiceOptions {
  onSessionDeleted?: (sessionId: string) => void
  /** 会话当前进的浏览器站点，放进空间概览；不给就一律没有站点。 */
  browserSite?: (sessionId: string) => Nullable<BrowserSiteContext>

  directories: {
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
