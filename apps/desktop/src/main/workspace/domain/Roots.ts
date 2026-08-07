import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'

import type { AgentSurfaceId } from '@velaros-ai/agent/protocol'
import type {
  BrowserNavigationHistoryRestore,
  BrowserSearchEngineId,
  BrowserSiteContext,
} from '@velaros-ai/browser/core'
import { resolveBrowserSearchOrNavigationInput } from '@velaros-ai/browser/core'
import { isEmpty, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { type ProjectRootEntry, ProjectRootSource } from '@velaros-ai/project'
import {
  getRelativePathInsideProjectRoot as getRelativePathInsideRoot,
  isPathInsideProjectRoot as isPathInsideRoot,
} from '@velaros-ai/project'

import { storagePathService } from '../../storage/core/PathService'

const log = Log.tag('WorkspaceRootService')

/**
 * 成员会话的工作区状态。
 *
 * v6 模型不变量（Folder+Session）：一个成员会话 = 一个创建即固定的工作区
 * （space + 身份键），会话内不存在工作区切换——「切换」发生在 folder 层
 * （切到另一个成员会话）。据此：
 * - roots 是由 UI 与会话装配登记的「授权备选」列表，供派发子 agent 使用，
 *   正常成员至多持有一个与 binding 对应的项目根；
 * - activeRoot 即该成员 binding 的项目根（system/browser 成员为 null）；
 * - executionRootOverride/sandboxRootOverride 是单次执行的临时覆盖，不属于 binding。
 */
interface WorkspaceSessionState {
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

interface ForkWorkspaceSessionContextOptions {
  /** 子会话可指定一个新的活动 root。 */
  activeRootOverride?: LooseOptional<string>
  /** 是否继承父会话浏览器站点上下文。 */
  inheritBrowserContext?: boolean
  /** 是否继承父执行任务的 sandbox root。 */
  inheritSandboxRoot?: boolean
  /** 子会话可指定独立 sandbox root。 */
  sandboxRootOverride?: LooseOptional<string>
}

interface WorkspaceRootServiceOptions {
  getBrowserSearchEngine?: () => BrowserSearchEngineId
}

interface WorkspaceRootAddOptions {
  activate?: boolean
}

interface ProjectRootsChangedEvent {
  sessionIds: string[]
}

type ProjectRootsListener = (event: ProjectRootsChangedEvent) => void

/**
 * 浏览器站点上下文变更事件。
 *
 * `navigationHistory` 只有「页面自己导航过来」这一路（运行时 `onSessionSiteChange` 回调）才带，
 * 用于让 renderer 恢复前进/后退栈；agent 主动 `enter_site` 没有历史可带。
 */
interface BrowserSiteContextChangedEvent {
  sessionId: string
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
}

type BrowserSiteContextListener = (event: BrowserSiteContextChangedEvent) => void

type WorkspaceRootKind = 'project' | 'system' | 'browser' | 'sandbox' | 'detached'
type WorkspaceRootResolutionSource =
  | 'active-root'
  | 'browser-workspace'
  | 'execution-root-override'
  | 'none'
  | 'sandbox-root'
  | 'system-workspace'
type WorkspaceRootResolutionReason =
  | 'active-root-selected'
  | 'browser-workspace-override'
  | 'execution-root-override'
  | 'root-unavailable'
  | 'sandbox-root-override'
  | 'system-workspace-fallback'

interface WorkspaceResolvedRoot {
  path: Nullable<string>
  kind: WorkspaceRootKind
  source: WorkspaceRootResolutionSource
  reason: WorkspaceRootResolutionReason
}

interface WorkspaceRootResolution {
  activeRoot: WorkspaceResolvedRoot
  executionRoot: WorkspaceResolvedRoot
}

/**
 * 工作区根上下文服务。
 *
 * 这个类负责会话到工作区根的状态：
 * - 每个 session 有一个隐藏系统/共享工作区，用于内部载荷、日志和工具产物。
 * - 用户可以添加多个项目工作区，并选择活动项目根。
 * - 浏览器模式会把网页相关制品放到独立浏览器工作区。
 * - 异步本地存储让深层存储和辅助器不必层层传会话标识。
 */
class WorkspaceRootService {
  /** 所有会话的工作区状态。 */
  private readonly sessionStates = new Map<string, WorkspaceSessionState>()
  /** 根目录集合变化时通知（例如启动/刷新 FS watcher）。 */
  private readonly projectRootsListeners = new Set<ProjectRootsListener>()
  /** 浏览器站点上下文变化时通知（renderer 据此挂载/卸载内嵌页面区域）。 */
  private readonly browserSiteListeners = new Set<BrowserSiteContextListener>()
  /** 父会话 -> 子会话，用于删除父会话时递归清理派生会话。 */
  private readonly childSessionIds = new Map<string, Set<string>>()
  /** 子会话 -> 父会话，用于重新 fork 时解除旧父子关系。 */
  private readonly parentSessionIds = new Map<string, string>()
  /** 当前 async 调用链上的会话状态。 */
  private readonly contextStorage = new AsyncLocalStorage<WorkspaceSessionState>()

  constructor(private readonly options: WorkspaceRootServiceOptions = {}) {}

  /** 在指定 session 上下文中运行回调，深层 workspace 代码可直接读取当前状态。 */
  public runWithSessionContext<T>(sessionId: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    return this.contextStorage.run({ ...state, agentSurfaceId: null }, callback)
  }

  /** 列出仍有状态的会话 id（含仅有隐藏系统工作区的会话）。 */
  public listSessionIds(): string[] {
    return [...this.sessionStates.keys()]
  }

  /** 监听 workspace roots/active root 变更（添加、移除、切换活动根）。 */
  public addProjectRootsListener(listener: ProjectRootsListener): () => void {
    this.projectRootsListeners.add(listener)
    return () => this.projectRootsListeners.delete(listener)
  }

  /**
   * 监听浏览器站点上下文变更（进入站点 / 离开站点）。
   *
   * **这条通道是内嵌 WebView 能否挂上的唯一前提**：renderer 的页面区域由
   * `workspaceOverview.browserSiteContext` 驱动（`hasBrowserContext` 为假就不发 attach IPC），
   * 而站点绑定发生在主进程。历史事故：`browser:enter_site` 只写主进程状态、不广播，
   * renderer 永远停在起始页 → `waitForSession` 每次 5 秒超时 → 模型陷入
   * 「未就绪→重试→未就绪」死循环。所以**任何**改写站点上下文的入口都必须经此通知，
   * 而不是由个别调用点自己记得广播。
   */
  public addBrowserSiteListener(listener: BrowserSiteContextListener): () => void {
    this.browserSiteListeners.add(listener)
    return () => this.browserSiteListeners.delete(listener)
  }

  private notifyBrowserSiteChanged(event: BrowserSiteContextChangedEvent): void {
    for (const listener of this.browserSiteListeners) {
      try {
        listener(event)
      } catch (error) {
        log.debug('browser site listener failed', { error })
        // 监听器失败不能影响站点上下文变更本身。
      }
    }
  }

  private notifyProjectRootsChanged(sessionIds: readonly string[]): void {
    const event = { sessionIds: [...new Set(sessionIds)] }
    for (const listener of this.projectRootsListeners) {
      try {
        listener(event)
      } catch (error) {
        log.debug('workspace roots listener failed', { error })
        // 监听器失败不能影响工作区根目录变更。
      }
    }
  }

  /**
   * 读取当前 AsyncLocalStorage 上下文中的 sessionId。
   *
   * 仅用于跨 session 归属性校验（如 WorkspaceTransactionPreviewCache rollback/preview）；
   * 大部分领域逻辑请走 getExecutionRootPath 等明确语义方法。
   */
  public getCurrentSessionId(): Nullable<string> {
    return toNullable(this.contextStorage.getStore()?.sessionId)
  }

  /** 把当前 Agent surface 绑定到本次异步执行链，供深层工作区副作用做 surface 收敛。 */
  public bindCurrentAgentSurface(agentSurfaceId: AgentSurfaceId): void {
    const state = this.contextStorage.getStore()
    if (state) state.agentSurfaceId = agentSurfaceId
  }

  public getCurrentAgentSurfaceId(): Nullable<AgentSurfaceId> {
    return toNullable(this.contextStorage.getStore()?.agentSurfaceId)
  }

  /** 从父 session 派生子 session，常用于子 Agent 或独立执行继承工作区上下文。 */
  public forkSessionContext(
    sourceSessionId: string,
    targetSessionId: string,
    options: ForkWorkspaceSessionContextOptions = {}
  ): void {
    const contextState = this.contextStorage.getStore()
    const sourceState =
      contextState?.sessionId === sourceSessionId
        ? contextState
        : this.ensureSessionState(sourceSessionId)
    const targetState = this.ensureSessionState(targetSessionId)

    if (sourceSessionId !== targetSessionId) {
      // target 可能之前已有父 session，先断开旧关系再挂到新父级下。
      this.detachFromParent(targetSessionId)
      const childIds = this.childSessionIds.get(sourceSessionId) ?? new Set<string>()
      childIds.add(targetSessionId)
      this.childSessionIds.set(sourceSessionId, childIds)
      this.parentSessionIds.set(targetSessionId, sourceSessionId)
    }

    targetState.roots = [...sourceState.roots]
    targetState.activeRoot = sourceState.activeRoot
    targetState.executionRootOverride = null
    targetState.sandboxRootOverride = options.sandboxRootOverride?.trim()
      ? resolve(options.sandboxRootOverride)
      : options.inheritSandboxRoot
        ? sourceState.sandboxRootOverride
        : null
    targetState.browserSiteContext = options.inheritBrowserContext
      ? sourceState.browserSiteContext
      : null
    targetState.switchAuthorizedRoots = [...sourceState.switchAuthorizedRoots]
    targetState.mutationAuthorizedRoots = [...sourceState.mutationAuthorizedRoots]

    if (options.activeRootOverride?.trim()) {
      // 显式 override：作为项目根加入 roots。
      const activeRootOverride = resolve(options.activeRootOverride)
      targetState.roots = this.mergeRoots(targetState.roots, activeRootOverride)
      targetState.activeRoot = activeRootOverride
    }

    this.notifyProjectRootsChanged([targetSessionId])
  }

  /** 临时把某个路径当作执行根运行回调，不改写 session 的持久 active root。 */
  public runWithRootOverride<T>(sessionId: string, path: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = this.resolveRootOverridePath(state, path)
    const overrideState: WorkspaceSessionState = {
      ...state,
      roots: this.mergeRoots(state.roots, resolvedPath),
      activeRoot: resolvedPath,
      executionRootOverride: resolvedPath,
    }

    return this.contextStorage.run(overrideState, callback)
  }

  /** 临时把某个 sandbox 当作执行根运行回调，不改写 session 持久 active root。 */
  public runWithSandboxRoot<T>(sessionId: string, path: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = this.resolveRootOverridePath(state, path)
    const overrideState: WorkspaceSessionState = {
      ...state,
      sandboxRootOverride: resolvedPath,
      executionRootOverride: null,
    }

    return this.contextStorage.run(overrideState, callback)
  }

  /** 临时切到浏览器站点工作区运行回调。 */
  public runWithBrowserWorkspace<T>(sessionId: string, url: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const browserSiteContext = this.createBrowserSiteContext(sessionId, url)
    const overrideState: WorkspaceSessionState = {
      ...state,
      executionRootOverride: browserSiteContext.workspaceRoot,
      browserSiteContext,
    }

    return this.contextStorage.run(overrideState, callback)
  }

  /** 进入浏览器站点上下文，并记录到 session 状态。 */
  public enterBrowserSiteContext(
    sessionId: string,
    url: string,
    options: { navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore> } = {}
  ): BrowserSiteContext {
    const state = this.ensureSessionState(sessionId)
    const browserSiteContext = this.createBrowserSiteContext(sessionId, url)
    state.browserSiteContext = browserSiteContext
    this.syncBrowserSiteContextIntoRunScope(sessionId, state, browserSiteContext)
    this.notifyBrowserSiteChanged({ sessionId, navigationHistory: options.navigationHistory })
    return browserSiteContext
  }

  /** 清除当前 session 的浏览器站点上下文。 */
  public clearBrowserSiteContext(sessionId: string): void {
    const state = this.ensureSessionState(sessionId)
    state.browserSiteContext = null
    this.syncBrowserSiteContextIntoRunScope(sessionId, state, null)
    this.notifyBrowserSiteChanged({ sessionId })
  }

  /**
   * 把站点上下文写穿进当前执行的 ALS 克隆态。
   *
   * runWithSessionContext 用浅拷贝快照包住整个执行；run 中途 enter/leave 站点只写
   * 持久 map 态的话，同一 run 内所有经 getCurrentState 的读取（isBrowserModeActive/
   * getBrowserSiteContext）仍看到克隆里的旧值——enter_browser_site 会当场自相矛盾
   * （绑定成功却报「尚未激活」）。这里只同步 browserSiteContext 一个字段；
   * runWithBrowserWorkspace 等显式覆盖作用域不经此路径，不受影响。
   */
  private syncBrowserSiteContextIntoRunScope(
    sessionId: string,
    persistentState: WorkspaceSessionState,
    browserSiteContext: Nullable<BrowserSiteContext>
  ): void {
    const contextState = this.contextStorage.getStore()
    if (!contextState || contextState === persistentState) return
    if (contextState.sessionId !== sessionId) return

    contextState.browserSiteContext = browserSiteContext
  }

  /** 获取当前/指定 session 的浏览器站点上下文。 */
  public getBrowserSiteContext(sessionId?: string): Nullable<BrowserSiteContext> {
    const scopedState = this.contextStorage.getStore()
    if (scopedState && (!sessionId || scopedState.sessionId === sessionId)) {
      // 显式浏览器工作区覆盖作用域（runWithBrowserWorkspace）优先生效。
      if (
        scopedState.browserSiteContext &&
        scopedState.executionRootOverride === scopedState.browserSiteContext.workspaceRoot
      )
        return scopedState.browserSiteContext

      // 普通 run 快照必须读穿持久态：站点上下文跟随页面导航，而导航事件与浏览器
      // actionQueue 里的站点同步发生在 ALS 作用域之外、永远更新不到 run 克隆——
      // 读克隆会让整个 run 拿着过期站点 URL，经工具前奏 openPage 反复把页面拉回
      // 旧站点（跨站点击后页面自动回跳的根因）。
      const persistentState = this.sessionStates.get(scopedState.sessionId)
      if (persistentState) return persistentState.browserSiteContext

      return scopedState.browserSiteContext
    }

    return this.getCurrentState(sessionId).browserSiteContext
  }

  /** 判断当前会话是否处于 browser mode。 */
  public isBrowserModeActive(sessionId?: string): boolean {
    return !!this.getBrowserSiteContext(sessionId)
  }

  /** 结构化解析 active/execution root，供调用方明确区分语义来源。 */
  public resolveWorkspaceRootState(sessionId?: string): WorkspaceRootResolution {
    return this.resolveWorkspaceRootStateFromState(this.getCurrentState(sessionId))
  }

  /** 读取当前公开活动项目 root；没有项目 root 时返回 null。 */
  public getActiveRootPath(sessionId?: string): Nullable<string> {
    return this.resolveWorkspaceRootState(sessionId).activeRoot.path
  }

  /** 读取 active root 的类型；只有 project root 才能暴露工作区工具。 */
  public getActiveRootKind(sessionId?: string): WorkspaceRootKind {
    return this.resolveWorkspaceRootState(sessionId).activeRoot.kind
  }

  /** 当前 active root 是否是公开项目 root（不含系统/浏览器/沙箱工作区）。 */
  public hasActiveProjectRoot(sessionId?: string): boolean {
    return this.getActiveRootKind(sessionId) === 'project'
  }

  /** 只读取已存在 session 的 active 项目 root；不会因 watcher 查询而创建新 session。 */
  public getKnownActiveProjectRootPath(sessionId: string): Nullable<string> {
    const state = this.sessionStates.get(sessionId)
    if (!state?.activeRoot) return null

    const activeRoot = resolve(state.activeRoot)
    if (!state.roots.some((rootPath) => resolve(rootPath) === activeRoot)) return null

    return existsSync(activeRoot) ? activeRoot : null
  }

  /** 只判断已存在 session 是否仍注册指定 user root；不会创建新 session。 */
  public hasKnownUserRoot(sessionId: string, rootPath: string): boolean {
    const state = this.sessionStates.get(sessionId)
    if (!state) return false

    const root = resolve(rootPath)
    return state.roots.some((candidate) => resolve(candidate) === root && existsSync(root))
  }

  /** 读取实际执行根；没有可用根时抛出用户可理解的错误。 */
  public getExecutionRootPath(sessionId?: string): string {
    const executionRoot = this.resolveWorkspaceRootState(sessionId).executionRoot.path
    if (!executionRoot) {
      throw new AppError('VALIDATION', '当前没有激活的工作区。请先添加并选择工作区。')
    }

    return executionRoot
  }

  /** 读取当前会话隐藏系统工作区根目录。 */
  public getSystemWorkspaceRootPath(sessionId?: string): Nullable<string> {
    return this.getCurrentState(sessionId).systemWorkspaceRoot
  }

  /** 将用户传入的 workspace root/path 解析为绝对路径。 */
  public resolveWorkspaceRootPath(sessionId: string, path?: string): string {
    const state = this.getCurrentState(sessionId)
    const trimmedPath = path?.trim()
    if (!trimmedPath) return this.getExecutionRootPath(sessionId)

    return this.resolveRootOverridePath(state, trimmedPath)
  }

  /** 解析授权根：返回覆盖该路径的最具体已授权根。 */
  public resolveProjectAuthorizationRootPath(sessionId: string, path?: string): string {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = this.resolveWorkspaceRootPath(sessionId, path)
    const candidates = [
      ...this.listMutationWorkspaceAuthorizationRoots(state),
      ...state.switchAuthorizedRoots,
      ...state.mutationAuthorizedRoots,
    ]
      .filter((candidate): candidate is string => !!candidate)
      .map((candidate) => resolve(candidate))
      .filter((candidate, index, allCandidates) => allCandidates.indexOf(candidate) === index)
      .filter((candidate) => this.isSameOrChild(candidate, resolvedPath))
      .sort((left, right) => right.length - left.length)

    // 候选根按路径长度降序，优先返回最具体的授权范围。
    return candidates[0] ?? resolvedPath
  }

  /** 判断路径是否位于隐藏系统工作区内。 */
  public isPathInSystemWorkspace(sessionId: string, path: string): boolean {
    const systemWorkspaceRoot = this.ensureSessionState(sessionId).systemWorkspaceRoot
    return !!systemWorkspaceRoot && this.isSameOrChild(systemWorkspaceRoot, resolve(path))
  }

  /** 找到覆盖某路径的最具体项目 root。 */
  public findProjectRootForPath(sessionId: string, path: string): Nullable<string> {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return toNullable(
      state.roots
        .map((rootPath) => resolve(rootPath))
        .filter((rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index)
        .filter((rootPath) => this.isSameOrChild(rootPath, resolvedPath))
        .sort((left, right) => right.length - left.length)[0]
    )
  }

  /** 判断路径是否位于项目工作区内。 */
  public isPathInProjectWorkspace(sessionId: string, path: string): boolean {
    return !!this.findProjectRootForPath(sessionId, path)
  }

  /** 判断当前 session 是否已有项目 root。 */
  public hasProjectRoot(sessionId: string): boolean {
    return !isEmpty(this.ensureSessionState(sessionId).roots)
  }

  /** 判断路径是否已经作为当前 session 的公开项目工作区 root 加入。 */
  public isWorkspaceRootRegistered(sessionId: string, path: string): boolean {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return state.roots.some((rootPath) => resolve(rootPath) === resolvedPath)
  }

  /** 判断是否允许切换到某个路径。 */
  public hasWorkspaceSwitchAuthorization(sessionId: string, path: string): boolean {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return (
      this.hasWorkspaceAuthorizationInRoots(
        this.listProjectWorkspaceAuthorizationRoots(state),
        resolvedPath
      ) ||
      state.switchAuthorizedRoots.some((rootPath) => this.isSameOrChild(rootPath, resolvedPath))
    )
  }

  /** 授权后续切换到某个工作区根。 */
  public grantWorkspaceSwitchAuthorization(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    state.switchAuthorizedRoots = this.mergeRoots(state.switchAuthorizedRoots, resolve(path))
  }

  /** 判断是否允许修改某个路径。 */
  public hasProjectMutationAuthorization(sessionId: string, path: string): boolean {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return (
      this.hasWorkspaceAuthorizationInRoots(
        this.listMutationWorkspaceAuthorizationRoots(state),
        resolvedPath
      ) ||
      state.mutationAuthorizedRoots.some((rootPath) => this.isSameOrChild(rootPath, resolvedPath))
    )
  }

  /** 授权后续修改某个工作区根。 */
  public grantProjectMutationAuthorization(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    state.mutationAuthorizedRoots = this.mergeRoots(state.mutationAuthorizedRoots, resolve(path))
  }

  /** 当前策略不允许任意访问 root 外路径；调用此方法会确保 session 状态存在。 */
  public canAccessOutsideRoot(sessionId?: string): boolean {
    this.getCurrentState(sessionId)
    return false
  }

  /** 列出公开项目 roots，并标注 active/removable/existence。隐藏 shared space 不在此公开。 */
  public listRoots(sessionId?: string): ProjectRootEntry[] {
    const state = this.getCurrentState(sessionId)
    const explicitRoots = state.roots.map((path) => resolve(path))
    const activeRoot = state.activeRoot ? resolve(state.activeRoot) : null

    return explicitRoots.map((path) => ({
      path,
      active: path === activeRoot,
      exists: existsSync(path),
      removable: true,
      source: ProjectRootSource.Project,
    }))
  }

  /** 添加 root；默认设为 active，恢复持久化 roots 时可只注册不激活。 */
  public addRoot(
    sessionId: string,
    path: string,
    options: WorkspaceRootAddOptions = {}
  ): ProjectRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    const shouldActivate = options.activate ?? true
    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = this.mergeRoots(state.roots, resolvedPath)
    if (shouldActivate) {
      state.activeRoot = resolvedPath
      state.browserSiteContext = null
    }
    this.syncScopedStateAfterRootMutation(sessionId, state)
    const roots = this.listRoots(sessionId)
    this.notifyProjectRootsChanged([sessionId])
    return roots
  }

  /** 移除公开项目 root；如果它正处于 active，则回退到下一个项目 root。 */
  public removeRoot(sessionId: string, path: string): ProjectRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    state.roots = state.roots.filter((rootPath) => rootPath !== resolvedPath)
    this.revokeWorkspaceAuthorizationScope(state, resolvedPath)

    if (state.activeRoot === resolvedPath) {
      state.activeRoot = toNullable(state.roots[0])
      state.browserSiteContext = null
    }

    this.syncScopedStateAfterRootMutation(sessionId, state)
    const roots = this.listRoots(sessionId)
    this.notifyProjectRootsChanged([sessionId])
    return roots
  }

  /** 选择 active root；未在 roots 中的路径会被校验后加入 roots。 */
  public setActiveRoot(sessionId: string, path: string): ProjectRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = this.mergeRoots(state.roots, resolvedPath)
    state.activeRoot = resolvedPath
    state.browserSiteContext = null
    this.syncScopedStateAfterRootMutation(sessionId, state)
    const roots = this.listRoots(sessionId)
    this.notifyProjectRootsChanged([sessionId])
    return roots
  }

  /** 切回系统工作区：系统工作区是隐藏 shared space，不进入公开 roots 列表。 */
  public setSystemWorkspaceActive(sessionId: string): ProjectRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    state.activeRoot = null
    state.browserSiteContext = null
    this.syncScopedStateAfterRootMutation(sessionId, state)
    const roots = this.listRoots(sessionId)
    this.notifyProjectRootsChanged([sessionId])
    return roots
  }

  /**
   * 删除 session 状态和对应磁盘工作区，并递归清理子 session。
   *
   * 使用 Promise.allSettled 让单个子 session 删除失败不中断兄弟清理；
   * 父状态和磁盘清理放进 finally，确保即便某个步骤异常，状态结构和文件系统
   * 不会停留在中间态。
   */
  public async deleteSession(sessionId: string): Promise<void> {
    const childSessionIds = [...(this.childSessionIds.get(sessionId) ?? [])]
    this.childSessionIds.delete(sessionId)

    const childResults = await Promise.allSettled(
      childSessionIds.map((childSessionId) => this.deleteSession(childSessionId))
    )
    const firstFailure = childResults.find((result) => result.status === 'rejected')

    try {
      const sessionWorkspacePath = storagePathService.getMemberSessionPath(sessionId)
      await rm(sessionWorkspacePath, {
        recursive: true,
        force: true,
      })
    } finally {
      this.detachFromParent(sessionId)
      this.sessionStates.delete(sessionId)
      this.notifyProjectRootsChanged([sessionId])
    }

    if (firstFailure?.status === 'rejected') {
      throw firstFailure.reason
    }
  }

  /** 优先使用 AsyncLocalStorage 当前状态，其次按 sessionId 查找，最后返回 detached 状态。 */
  private getCurrentState(sessionId?: string): WorkspaceSessionState {
    const contextState = this.contextStorage.getStore()
    if (contextState && (!sessionId || contextState.sessionId === sessionId)) return contextState

    if (sessionId) return this.ensureSessionState(sessionId)

    return this.createDetachedState()
  }

  private syncScopedStateAfterRootMutation(
    sessionId: string,
    canonicalState: WorkspaceSessionState
  ): void {
    const scopedState = this.contextStorage.getStore()
    if (!scopedState || scopedState.sessionId !== sessionId || scopedState === canonicalState)
      return

    scopedState.roots = [...canonicalState.roots]
    scopedState.activeRoot = canonicalState.activeRoot
    scopedState.browserSiteContext = canonicalState.browserSiteContext
    scopedState.switchAuthorizedRoots = [...canonicalState.switchAuthorizedRoots]
    scopedState.mutationAuthorizedRoots = [...canonicalState.mutationAuthorizedRoots]
  }

  /** 确保 session 状态存在；普通 session 只默认拥有应用管理的隐藏系统工作区。 */
  private ensureSessionState(sessionId: string): WorkspaceSessionState {
    const existingState = this.sessionStates.get(sessionId)
    if (existingState) return existingState

    const nextState: WorkspaceSessionState = {
      sessionId,
      agentSurfaceId: null,
      // system 执行根 = 成员目录下 workspace/ 分区；archive/（聊天存档）在执行根外，
      // 模型天然不可见，不再依赖保留名黑名单遮掩。目录惰性创建（首次作为执行根时）。
      systemWorkspaceRoot: storagePathService.getSessionScratchPath(sessionId),
      roots: [],
      activeRoot: null,
      executionRootOverride: null,
      sandboxRootOverride: null,
      browserSiteContext: null,
      switchAuthorizedRoots: [],
      mutationAuthorizedRoots: [],
    }
    // systemWorkspaceRoot 复用旧会话目录，作为隐藏 shared space 存放载荷、日志和内部工具文件。
    this.sessionStates.set(sessionId, nextState)
    return nextState
  }

  /** 没有 session 上下文时使用的空状态，避免只读调用直接崩溃。 */
  private createDetachedState(): WorkspaceSessionState {
    return {
      sessionId: 'detached',
      agentSurfaceId: null,
      systemWorkspaceRoot: null,
      roots: [],
      activeRoot: null,
      executionRootOverride: null,
      sandboxRootOverride: null,
      browserSiteContext: null,
      switchAuthorizedRoots: [],
      mutationAuthorizedRoots: [],
    }
  }

  /**
   * 注册 root 与执行期 root 是授权事实来源，`switch/mutationAuthorizedRoots`
   * 只保存额外授权范围，避免 removeRoot 后残留重复状态。
   */
  private listProjectWorkspaceAuthorizationRoots(state: WorkspaceSessionState): string[] {
    return [...state.roots, state.executionRootOverride, state.sandboxRootOverride]
      .filter((rootPath): rootPath is string => !!rootPath)
      .map((rootPath) => resolve(rootPath))
      .filter((rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index)
  }

  private listMutationWorkspaceAuthorizationRoots(state: WorkspaceSessionState): string[] {
    return [state.systemWorkspaceRoot, ...this.listProjectWorkspaceAuthorizationRoots(state)]
      .filter((rootPath): rootPath is string => !!rootPath)
      .map((rootPath) => resolve(rootPath))
      .filter((rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index)
  }

  private hasWorkspaceAuthorizationInRoots(rootPaths: string[], resolvedPath: string): boolean {
    return rootPaths.some((rootPath) => this.isSameOrChild(rootPath, resolvedPath))
  }

  /** 移除指定 root 范围内的额外授权；注册 root 本身由 roots/branch state 动态提供。 */
  private revokeWorkspaceAuthorizationScope(state: WorkspaceSessionState, path: string): void {
    const resolvedPath = resolve(path)
    const keepOutsideScope = (rootPath: string): boolean =>
      !this.isSameOrChild(resolvedPath, resolve(rootPath))

    state.switchAuthorizedRoots = state.switchAuthorizedRoots.filter(keepOutsideScope)
    state.mutationAuthorizedRoots = state.mutationAuthorizedRoots.filter(keepOutsideScope)
  }

  /** 从父子关系索引中移除指定 session。 */
  private detachFromParent(sessionId: string): void {
    const parentSessionId = this.parentSessionIds.get(sessionId)
    if (!parentSessionId) return

    this.parentSessionIds.delete(sessionId)
    const siblingIds = this.childSessionIds.get(parentSessionId)
    siblingIds?.delete(sessionId)
    if (siblingIds?.size === 0) {
      this.childSessionIds.delete(parentSessionId)
    }
  }

  /** 合并 root 列表并去重，所有路径先解析为绝对路径。 */
  private mergeRoots(roots: string[], nextRootPath: string): string[] {
    return [...roots.map((rootPath) => resolve(rootPath)), nextRootPath].filter(
      (rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index
    )
  }

  /**
   * 防止把 app 受管的成员会话容器（scratch/archive/browser 分区）当作普通项目 root 选择。
   * systemWorkspaceRoot = <member>/workspace，其父级即成员容器目录。
   */
  private assertRootPathIsSelectable(state: WorkspaceSessionState, resolvedPath: string): void {
    if (!state.systemWorkspaceRoot) return

    const memberContainerPath = dirname(resolve(state.systemWorkspaceRoot))
    if (getRelativePathInsideRoot(memberContainerPath, resolvedPath)) {
      throw new AppError('PERMISSION', 'app 受管的会话工作区目录不能作为项目工作区加入。')
    }
  }

  /** 判断 childPath 是否等于 parentPath 或位于其内部。 */
  private isSameOrChild(parentPath: string, childPath: string): boolean {
    return isPathInsideRoot(parentPath, childPath)
  }

  /** 目录惰性物化；创建失败仅记录，真正写文件时调用方会收到更精确的 ENOENT。 */
  private ensureDirectoryExists(path: string): void {
    if (existsSync(path)) return
    try {
      mkdirSync(path, { recursive: true })
    } catch (error) {
      log.debug('failed to materialize execution root directory', { path, error })
    }
  }

  /** 按持久状态判断 root 来源，避免把系统/浏览器/沙箱目录当成项目。 */
  private classifyRootKind(
    state: WorkspaceSessionState,
    path: Nullable<string>
  ): WorkspaceRootKind {
    if (!path) return 'detached'

    const resolvedPath = resolve(path)
    if (
      state.browserSiteContext &&
      this.isSameOrChild(state.browserSiteContext.workspaceRoot, resolvedPath)
    )
      return 'browser'

    if (state.sandboxRootOverride && this.isSameOrChild(state.sandboxRootOverride, resolvedPath))
      return 'sandbox'

    if (state.roots.some((rootPath) => this.isSameOrChild(rootPath, resolvedPath))) return 'project'

    if (state.systemWorkspaceRoot && this.isSameOrChild(state.systemWorkspaceRoot, resolvedPath))
      return 'system'

    return 'detached'
  }

  private resolveWorkspaceRootStateFromState(
    state: WorkspaceSessionState
  ): WorkspaceRootResolution {
    return {
      activeRoot: this.resolveActiveWorkspaceRoot(state),
      executionRoot: this.resolveExecutionWorkspaceRoot(state),
    }
  }

  private resolveActiveWorkspaceRoot(state: WorkspaceSessionState): WorkspaceResolvedRoot {
    if (state.activeRoot)
      return this.createResolvedRoot(state, state.activeRoot, 'active-root', 'active-root-selected')

    return this.createResolvedRoot(state, null, 'none', 'root-unavailable')
  }

  private resolveExecutionWorkspaceRoot(state: WorkspaceSessionState): WorkspaceResolvedRoot {
    if (state.sandboxRootOverride)
      return this.createResolvedRoot(
        state,
        state.sandboxRootOverride,
        'sandbox-root',
        'sandbox-root-override'
      )

    if (state.executionRootOverride) {
      if (this.isBrowserWorkspaceRoot(state, state.executionRootOverride))
        return this.createResolvedRoot(
          state,
          state.executionRootOverride,
          'browser-workspace',
          'browser-workspace-override'
        )

      return this.createResolvedRoot(
        state,
        state.executionRootOverride,
        'execution-root-override',
        'execution-root-override'
      )
    }

    const activeRoot = this.resolveActiveWorkspaceRoot(state)
    if (activeRoot.path) return activeRoot

    if (state.systemWorkspaceRoot) {
      // scratch 执行根惰性物化：状态初始化只记路径，首次真正作为执行根时才建目录。
      this.ensureDirectoryExists(state.systemWorkspaceRoot)
      return this.createResolvedRoot(
        state,
        state.systemWorkspaceRoot,
        'system-workspace',
        'system-workspace-fallback'
      )
    }

    return activeRoot
  }

  private createResolvedRoot(
    state: WorkspaceSessionState,
    path: Nullable<string>,
    source: WorkspaceRootResolutionSource,
    reason: WorkspaceRootResolutionReason
  ): WorkspaceResolvedRoot {
    return {
      path,
      kind: this.classifyRootKind(state, path),
      source,
      reason,
    }
  }

  private isBrowserWorkspaceRoot(state: WorkspaceSessionState, path: string): boolean {
    return (
      !!state.browserSiteContext &&
      this.isSameOrChild(state.browserSiteContext.workspaceRoot, resolve(path))
    )
  }

  /**
   * 根据 URL 生成浏览器站点专属工作区。
   *
   * **按站点分格，不按会话**：登录态早已是全局单 partition、站点记忆早已按 origin 分格，
   * 只有站点工作区还按 sessionId 分家——同一个「站点」于是有三种粒度，谁也说不清空间
   * manifest 里 `identityStrategy: 'origin'` 到底承诺了什么。新会话读得到旧会话攒下的
   * recipe / 快照 / 用户脚本，这是用户对「站点资产」的默认预期。
   *
   * 旧的会话内路径进 `legacyWorkspaceRoots` 只读回退（存在才挂，避免凭空造空目录）。
   */
  private createBrowserSiteContext(sessionId: string, url: string): BrowserSiteContext {
    const normalizedUrl = resolveBrowserSearchOrNavigationInput(url, {
      searchEngine: this.options.getBrowserSearchEngine?.(),
    })
    if (!normalizedUrl) {
      throw new AppError('VALIDATION', '浏览器网站 URL 不能为空。')
    }

    const legacyWorkspaceRoot = storagePathService.getSessionBrowserSiteWorkspacePath(
      sessionId,
      normalizedUrl
    )
    return {
      url: normalizedUrl,
      workspaceRoot: storagePathService.getBrowserSiteWorkspaceDir(normalizedUrl),
      ...(existsSync(legacyWorkspaceRoot) ? { legacyWorkspaceRoots: [legacyWorkspaceRoot] } : {}),
    }
  }

  /** 解析 root override：绝对路径直接 resolve，相对路径基于当前执行根。 */
  private resolveRootOverridePath(state: WorkspaceSessionState, path: string): string {
    if (isAbsolute(path)) return resolve(path)

    const baseRoot = this.resolveExecutionWorkspaceRoot(state).path
    return baseRoot ? resolve(baseRoot, path) : resolve(path)
  }
}

export { WorkspaceRootService }
export type {
  WorkspaceResolvedRoot,
  WorkspaceRootKind,
  WorkspaceRootResolution,
  WorkspaceRootResolutionReason,
  WorkspaceRootResolutionSource,
}
