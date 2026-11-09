/** Desktop 壳跨空间共享的会话寻址与组合快照。 */

import type { BrowserSiteContext } from '@velaros-ai/capabilities/browser/contracts'

/** 会话绑定的一个工作区根目录。 */
export interface ProjectRootEntry {
  path: string
  active: boolean
  exists: boolean
}

/** Desktop 壳组合 System、Project 与 Browser 状态的空间快照。 */
export interface DesktopSpaceOverview {
  projectRoots: ProjectRootEntry[]
  activeProjectRoot: Nullable<string>
  browserSiteContext: Nullable<BrowserSiteContext>
}

export interface DesktopSessionRequest {
  sessionId: string
}
