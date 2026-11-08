/** Desktop Project 空间 IPC contracts. */

import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'

/** `git status --porcelain` 的一条：两个状态字符（暂存区、工作区）与相对项目根的路径。 */
export interface ProjectGitFileStatusEntry {
  path: string
  indexStatus: string
  workTreeStatus: string
}

export interface DesktopProjectGitStatusRequest {
  sessionId: string
  projectRoot: string
}

/**
 * 项目根里有改动的条目，给文件树画 Git 状态装饰。路径相对项目根、分隔符为 `/`；不在 git
 * 工作区里时 `repository` 为 false、没有条目。改动太多、输出被截断时 `truncated` 为 true，
 * `entries` 只是其中一部分。
 */
export interface DesktopProjectGitStatus {
  projectRoot: string
  repository: boolean
  entries: ProjectGitFileStatusEntry[]
  truncated: boolean
}

export interface ProjectReadFileResult {
  path: string
  content: string
  totalLines: number
  startLine: number
  endLine: number
  totalChars: number
  returnedChars: number
  truncated: boolean
  hasMore?: boolean
  remainingLines?: number
  nextStartLine?: LooseOptional<number>
}

export interface DesktopProjectRootsChangedEvent {
  sessionId: string
  overview: DesktopSpaceOverview
}

export interface DesktopProjectFilesChangedEvent {
  kind: 'velaros.projectFilesChanged'
  source?: 'filesystem-watch' | 'file-change-transaction'
  rootPath: string
  paths: string[]
  sessionIds: string[]
  changedAt: number
}

export interface DesktopProjectRootAddOptions {
  /** 默认添加后激活；恢复持久化 roots 时可关闭，避免抢占当前活动工作区。 */
  activate?: boolean
}

export interface DesktopProjectRootRequest extends DesktopSessionRequest {
  path: string
}

/** 添加项目根时可以只登记；选择项目根始终激活。 */
export interface DesktopProjectRootAddRequest
  extends DesktopProjectRootRequest, DesktopProjectRootAddOptions {}
