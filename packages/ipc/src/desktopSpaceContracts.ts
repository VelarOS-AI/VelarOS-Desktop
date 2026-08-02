/** Desktop 壳跨空间共享的会话寻址与组合快照。 */

import type { BrowserSiteContext } from '@velaros-ai/browser/core/contracts'
import type { ProjectRootEntry } from '@velaros-ai/project/contracts'

/** Desktop 壳组合 System、Project 与 Browser 状态的空间快照。 */
export type DesktopIntegrationCapabilityId =
  | 'open-path'
  | 'reveal-path'
  | 'open-application'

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
