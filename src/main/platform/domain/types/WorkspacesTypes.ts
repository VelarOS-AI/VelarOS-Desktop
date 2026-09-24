import type { DesktopIntegrationDescriptor } from '@velaros/ipc'
import type { AgentSurfaceId } from '@velaros-ai/agent/protocol'
import type {
  BrowserNavigationHistoryRestore,
  BrowserSearchEngineId,
  BrowserSiteContext,
} from '@velaros-ai/velaros/browser/contracts'

/**
 * 成员会话的工作区状态。
 * UI 与装配登记项目根、目录授权和站点关联；异步执行作用域持有自己的临时根与 Agent surface。
 * 成员 scratch 目录由宿主注入，实际执行使用时才创建。
 */
export interface WorkspaceSessionState {
  /** 创建代次，异步快照只能访问同一代的会话。 */
  generation: number
  /** renderer/source 会话 id。 */
  sessionId: string
  /** 当前异步执行链的 Agent surface；只存在于上下文副本，不写回 session 状态。 */
  agentSurfaceId: Nullable<AgentSurfaceId>
  /** 每个成员固定拥有的 scratch 执行根（<member>/workspace，system 空间执行根）。 */
  systemWorkspaceRoot: Nullable<string>
  /** 用户显式添加的项目根目录。 */
  roots: string[]
  /** 当前默认项目根，工具和 Workbench 默认从这里解析相对路径。 */
  activeRoot: Nullable<string>
  /** 单次执行临时覆盖的根目录，例如 browser workspace 或显式 root override。 */
  executionRootOverride: Nullable<string>
  /** 单次执行任务的 sandbox 根目录；只覆盖 execution root，不改变 active root。 */
  sandboxRootOverride: Nullable<string>
  /** 当前会话绑定的浏览器站点上下文。 */
  browserSiteContext: Nullable<BrowserSiteContext>
  /** 允许切换到的额外根目录。 */
  switchAuthorizedRoots: string[]
  /** 允许写入/修改的额外根目录。 */
  mutationAuthorizedRoots: string[]
}

export interface ForkWorkspaceSessionContextOptions {
  /** 子会话可指定一个新的活动 root。 */
  activeRootOverride?: LooseOptional<string>
  /** 是否继承父会话浏览器站点上下文。 */
  inheritBrowserContext?: boolean
  /** 是否继承父执行任务的 sandbox root。 */
  inheritSandboxRoot?: boolean
  /** 子会话可指定独立 sandbox root。 */
  sandboxRootOverride?: LooseOptional<string>
}

export type WorkspaceDeleteListener = (sessionId: string) => void | Promise<void>

export interface WorkspaceRootServiceOptions {
  listProviders?: () => DesktopIntegrationDescriptor[]
  onSessionDeleted?: (sessionId: string) => void

  directories: {
    sessionPath(sessionId: string): string
    scratchPath(sessionId: string): string
    browserPath(url: string): string
  }
  getBrowserSearchEngine?: () => BrowserSearchEngineId
}

export interface WorkspaceRootAddOptions {
  activate?: boolean
}

export interface ProjectRootsChangedEvent {
  sessionIds: string[]
}

export type ProjectRootsListener = (event: ProjectRootsChangedEvent) => void

/**
 * 浏览器站点上下文变更事件。
 *
 * `navigationHistory` 只有「页面自己导航过来」这一路（运行时 `onSessionSiteChange` 回调）才带，
 * 用于让 renderer 恢复前进/后退栈；agent 主动 `enter_site` 没有历史可带。
 */
export interface BrowserSiteContextChangedEvent {
  sessionId: string
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
}

export type BrowserSiteContextListener = (event: BrowserSiteContextChangedEvent) => void

export type WorkspaceRootKind = 'project' | 'system' | 'browser' | 'sandbox' | 'detached'
export type WorkspaceRootResolutionSource =
  | 'active-root'
  | 'browser-workspace'
  | 'execution-root-override'
  | 'none'
  | 'sandbox-root'
  | 'system-workspace'
export type WorkspaceRootResolutionReason =
  | 'active-root-selected'
  | 'browser-workspace-override'
  | 'execution-root-override'
  | 'root-unavailable'
  | 'sandbox-root-override'
  | 'system-workspace-fallback'

export interface WorkspaceResolvedRoot {
  path: Nullable<string>
  kind: WorkspaceRootKind
  source: WorkspaceRootResolutionSource
  reason: WorkspaceRootResolutionReason
}

export interface WorkspaceRootResolution {
  activeRoot: WorkspaceResolvedRoot
  executionRoot: WorkspaceResolvedRoot
}

/** Desktop 工作区列表中的项目根；是否存在由宿主查询。 */
export interface WorkspaceRootEntry {
  path: string
  active: boolean
  exists: boolean
  removable: boolean
  source: 'project'
}
