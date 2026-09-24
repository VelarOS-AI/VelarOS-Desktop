/** Desktop 壳跨空间共享的会话寻址与组合快照。 */

import type { BrowserSiteContext } from '@velaros-ai/velaros/browser/contracts'

/** 工作区根目录的来源；目前只有用户添加的项目目录。 */
export const ProjectRootSource = {
  Project: 'project',
} as const
export type ProjectRootSource = (typeof ProjectRootSource)[keyof typeof ProjectRootSource]

export function isProjectRootSource(source: unknown): source is typeof ProjectRootSource.Project {
  return source === ProjectRootSource.Project
}

/** 会话绑定的一个工作区根目录。 */
export interface ProjectRootEntry {
  path: string
  active: boolean
  exists: boolean
  removable: boolean
  source: ProjectRootSource
}

/** Desktop 壳组合 System、Project 与 Browser 状态的空间快照。 */
export type DesktopIntegrationCapabilityId = 'open-path' | 'reveal-path' | 'open-application'

export interface DesktopIntegrationDescriptor {
  id: string
  label: string
  description: string
  capabilities: DesktopIntegrationCapabilityId[]
}

export interface DesktopSpaceOverview {
  providers: DesktopIntegrationDescriptor[]
  projectRoots: ProjectRootEntry[]
  activeProjectRoot: Nullable<string>
  browserSiteContext: Nullable<BrowserSiteContext>
}

export interface DesktopSessionRequest {
  sessionId: string
}
