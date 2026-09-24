import type { DesktopSpaceOverview } from '@velaros/ipc'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { isEmpty, Log, toNullable } from '@velaros-ai/core'
import { userFacingError } from '@shared/errors/UserFacingError'
import type { AgentSurfaceId } from '@velaros-ai/agent/protocol'
import type {
  BrowserNavigationHistoryRestore,
  BrowserSiteContext,
} from '@velaros-ai/velaros/browser/contracts'
import { browserAddress } from '@velaros-ai/velaros/browser/renderer'
import { rejectedReasons } from '../../utils/async'
import type {
  WorkspaceSessionState,
  WorkspaceDeleteListener,
  ForkWorkspaceSessionContextOptions,
  WorkspaceRootServiceOptions,
  WorkspaceRootAddOptions,
  WorkspaceRootEntry,
  WorkspaceRootKind,
  WorkspaceRootResolution,
  ProjectRootsListener,
  BrowserSiteContextListener,
  BrowserSiteContextChangedEvent,
} from '../../domain/types/WorkspacesTypes'
import {
  createDetachedState,
  mergeRoots,
  resolveRootOverridePath,
  resolveWorkspaceRootStateFromState,
  listMutationWorkspaceAuthorizationRoots,
  listProjectWorkspaceAuthorizationRoots,
  hasWorkspaceAuthorizationInRoots,
  isSameOrChild,
} from '../../domain/rules/WorkspacesRules'

const log = Log.tag('WorkspaceRootService')

/** 成员绑定、执行作用域、目录授权与站点关联的应用服务。 */
export interface WorkspaceRootServiceApi {
  getOverview(sessionId: string): DesktopSpaceOverview
  addDeleteListener(listener: WorkspaceDeleteListener): () => void
  runWithSessionContext<T>(sessionId: string, callback: () => T): T
  listSessionIds(): string[]
  addProjectRootsListener(listener: ProjectRootsListener): () => void
  addBrowserSiteListener(listener: BrowserSiteContextListener): () => void
  getCurrentSessionId(): Nullable<string>
  bindCurrentAgentSurface(agentSurfaceId: AgentSurfaceId): void
  getCurrentAgentSurfaceId(): Nullable<AgentSurfaceId>
  forkSessionContext(
    sourceSessionId: string,
    targetSessionId: string,
    options?: ForkWorkspaceSessionContextOptions
  ): void
  runWithRootOverride<T>(sessionId: string, path: string, callback: () => T): T
  runWithSandboxRoot<T>(sessionId: string, path: string, callback: () => T): T
  runWithBrowserWorkspace<T>(sessionId: string, url: string, callback: () => T): T
  enterBrowserSiteContext(
    sessionId: string,
    url: string,
    options?: { navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore> }
  ): BrowserSiteContext
  clearBrowserSiteContext(sessionId: string): void
  getBrowserSiteContext(sessionId?: string): Nullable<BrowserSiteContext>
  isBrowserModeActive(sessionId?: string): boolean
  resolveWorkspaceRootState(sessionId?: string): WorkspaceRootResolution
  getActiveRootPath(sessionId?: string): Nullable<string>
  getActiveRootKind(sessionId?: string): WorkspaceRootKind
  hasActiveProjectRoot(sessionId?: string): boolean
  getKnownActiveProjectRootPath(sessionId: string): Nullable<string>
  hasKnownUserRoot(sessionId: string, rootPath: string): boolean
  getExecutionRootPath(sessionId?: string): string
  getSystemWorkspaceRootPath(sessionId?: string): Nullable<string>
  resolveWorkspaceRootPath(sessionId: string, path?: string): string
  resolveProjectAuthorizationRootPath(sessionId: string, path?: string): string
  isPathInSystemWorkspace(sessionId: string, path: string): boolean
  findProjectRootForPath(sessionId: string, path: string): Nullable<string>
  isPathInProjectWorkspace(sessionId: string, path: string): boolean
  hasProjectRoot(sessionId: string): boolean
  isWorkspaceRootRegistered(sessionId: string, path: string): boolean
  hasWorkspaceSwitchAuthorization(sessionId: string, path: string): boolean
  grantWorkspaceSwitchAuthorization(sessionId: string, path: string): void
  hasProjectMutationAuthorization(sessionId: string, path: string): boolean
  grantProjectMutationAuthorization(sessionId: string, path: string): void
  canAccessOutsideRoot(sessionId?: string): boolean
  listRoots(sessionId?: string): WorkspaceRootEntry[]
  addRoot(sessionId: string, path: string, options?: WorkspaceRootAddOptions): WorkspaceRootEntry[]
  removeRoot(sessionId: string, path: string): WorkspaceRootEntry[]
  setActiveRoot(sessionId: string, path: string): WorkspaceRootEntry[]
  setSystemWorkspaceActive(sessionId: string): WorkspaceRootEntry[]
  deleteSession(sessionId: string): Promise<void>
  close(): Promise<void>
}

export class WorkspaceRootService implements WorkspaceRootServiceApi {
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

  private readonly deleteListeners = new Set<WorkspaceDeleteListener>()

  private generation = 0
  private readonly deleting = new Map<string, Promise<void>>()
  private closing?: Promise<void>

  constructor(private readonly options: WorkspaceRootServiceOptions) {}

  /** 工作区概览由同一份会话绑定状态生成。 */
  public getOverview(sessionId: string): DesktopSpaceOverview {
    return {
      providers: this.options.listProviders?.() ?? [],
      projectRoots: this.listRoots(sessionId),
      activeProjectRoot: this.hasActiveProjectRoot(sessionId)
        ? this.getActiveRootPath(sessionId)
        : null,
      browserSiteContext: this.getBrowserSiteContext(sessionId),
    }
  }

  /** 会话删除时释放执行侧关联状态；订阅由执行资源与本服务共同管理。 */
  public addDeleteListener(listener: WorkspaceDeleteListener): () => void {
    this.assertAvailable()
    this.deleteListeners.add(listener)
    return () => this.deleteListeners.delete(listener)
  }

  /** 在指定 session 上下文中运行回调，深层 workspace 代码可直接读取当前状态。 */
  public runWithSessionContext<T>(sessionId: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    return this.contextStorage.run({ ...state, agentSurfaceId: null }, callback)
  }

  /** 列出仍有状态的会话 id（含仅有隐藏系统工作区的会话）。 */
  public listSessionIds(): string[] {
    return [...this.sessionStates.keys()].filter((id) => !this.deleting.has(id))
  }

  /** 监听 workspace roots/active root 变更（添加、移除、切换活动根）。 */
  public addProjectRootsListener(listener: ProjectRootsListener): () => void {
    this.assertAvailable()
    this.projectRootsListeners.add(listener)
    return () => this.projectRootsListeners.delete(listener)
  }

  /** 监听进入和离开站点；renderer 依据此事件刷新概览并挂载对应页面。 */
  public addBrowserSiteListener(listener: BrowserSiteContextListener): () => void {
    this.assertAvailable()
    this.browserSiteListeners.add(listener)
    return () => this.browserSiteListeners.delete(listener)
  }

  private notifyBrowserSiteChanged(event: BrowserSiteContextChangedEvent): void {
    if (this.closing) return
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
    if (this.closing) return
    const changedIds = [...new Set(sessionIds)]
    for (const listener of this.projectRootsListeners) {
      try {
        listener({ sessionIds: [...changedIds] })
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
    const state = this.contextStorage.getStore()
    this.assertAvailable(state?.sessionId)
    if (state) this.assertActiveState(state)
    return toNullable(state?.sessionId)
  }

  /** 把当前 Agent surface 绑定到本次异步执行链，供深层工作区副作用做 surface 收敛。 */
  public bindCurrentAgentSurface(agentSurfaceId: AgentSurfaceId): void {
    const state = this.contextStorage.getStore()
    this.assertAvailable(state?.sessionId)
    if (state) {
      this.assertActiveState(state)
      state.agentSurfaceId = agentSurfaceId
    }
  }

  public getCurrentAgentSurfaceId(): Nullable<AgentSurfaceId> {
    const state = this.contextStorage.getStore()
    this.assertAvailable(state?.sessionId)
    if (state) this.assertActiveState(state)
    return toNullable(state?.agentSurfaceId)
  }

  /** 从父 session 派生子 session，常用于子 Agent 或独立执行继承工作区上下文。 */
  public forkSessionContext(
    sourceSessionId: string,
    targetSessionId: string,
    options: ForkWorkspaceSessionContextOptions = {}
  ): void {
    // 目标关闭时先拒绝，避免随后读取源会话时惰性创建无关状态。
    this.assertAvailable(targetSessionId)
    for (
      let ancestor: string | undefined = sourceSessionId;
      ancestor;
      ancestor = this.parentSessionIds.get(ancestor)
    ) {
      if (ancestor === targetSessionId)
        throw userFacingError('VALIDATION', '会话不能从自身或其后代派生。', {
          key: 'errors.workspaceRoots.cyclicSession',
        })
    }
    const sourceState = this.getCurrentState(sourceSessionId)
    const targetState = this.ensureSessionState(targetSessionId)

    this.detachFromParent(targetSessionId)
    const childIds = this.childSessionIds.get(sourceSessionId) ?? new Set<string>()
    childIds.add(targetSessionId)
    this.childSessionIds.set(sourceSessionId, childIds)
    this.parentSessionIds.set(targetSessionId, sourceSessionId)

    targetState.roots = [...sourceState.roots]
    targetState.activeRoot = sourceState.activeRoot
    targetState.executionRootOverride = null
    targetState.sandboxRootOverride = options.sandboxRootOverride?.trim()
      ? resolve(options.sandboxRootOverride)
      : options.inheritSandboxRoot
        ? sourceState.sandboxRootOverride
        : null
    targetState.browserSiteContext = options.inheritBrowserContext
      ? this.getBrowserSiteContext(sourceSessionId)
      : null
    targetState.switchAuthorizedRoots = [...sourceState.switchAuthorizedRoots]
    targetState.mutationAuthorizedRoots = [...sourceState.mutationAuthorizedRoots]

    if (options.activeRootOverride?.trim()) {
      // 显式 override：作为项目根加入 roots。
      const activeRootOverride = resolve(options.activeRootOverride)
      targetState.roots = mergeRoots(targetState.roots, activeRootOverride)
      targetState.activeRoot = activeRootOverride
    }

    this.notifyProjectRootsChanged([targetSessionId])
  }

  /** 临时把某个路径当作执行根运行回调，不改写 session 的持久 active root。 */
  public runWithRootOverride<T>(sessionId: string, path: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = resolveRootOverridePath(state, path)
    const overrideState: WorkspaceSessionState = {
      ...state,
      roots: mergeRoots(state.roots, resolvedPath),
      activeRoot: resolvedPath,
      executionRootOverride: resolvedPath,
    }

    return this.contextStorage.run(overrideState, callback)
  }

  /** 临时把某个 sandbox 当作执行根运行回调，不改写 session 持久 active root。 */
  public runWithSandboxRoot<T>(sessionId: string, path: string, callback: () => T): T {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = resolveRootOverridePath(state, path)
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
    const browserSiteContext = this.createBrowserSiteContext(url)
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
    const browserSiteContext = this.createBrowserSiteContext(url)
    state.browserSiteContext = browserSiteContext
    this.syncBrowserSiteContextIntoRunScope(sessionId, state, browserSiteContext)
    this.notifyBrowserSiteChanged({ sessionId, navigationHistory: options.navigationHistory })
    return { ...browserSiteContext }
  }

  /** 清除当前 session 的浏览器站点上下文。 */
  public clearBrowserSiteContext(sessionId: string): void {
    const state = this.ensureSessionState(sessionId)
    state.browserSiteContext = null
    this.syncBrowserSiteContextIntoRunScope(sessionId, state, null)
    this.notifyBrowserSiteChanged({ sessionId })
  }

  /** 同步当前普通执行链的站点快照；显式浏览器作用域保持本次绑定。 */
  private syncBrowserSiteContextIntoRunScope(
    sessionId: string,
    persistentState: WorkspaceSessionState,
    browserSiteContext: Nullable<BrowserSiteContext>
  ): void {
    const contextState = this.contextStorage.getStore()
    if (!contextState || contextState === persistentState) return
    if (contextState.sessionId !== sessionId) return
    if (
      contextState.browserSiteContext &&
      contextState.executionRootOverride === contextState.browserSiteContext.workspaceRoot
    )
      return

    contextState.browserSiteContext = browserSiteContext
  }

  /** 获取当前/指定 session 的浏览器站点上下文。 */
  public getBrowserSiteContext(sessionId?: string): Nullable<BrowserSiteContext> {
    const state = this.getCurrentState(sessionId)
    const explicit =
      state.browserSiteContext &&
      state.executionRootOverride === state.browserSiteContext.workspaceRoot
    const persistentState = this.sessionStates.get(state.sessionId)
    const context =
      explicit || !persistentState ? state.browserSiteContext : persistentState.browserSiteContext
    return context ? { ...context } : null
  }

  /** 判断当前会话是否处于 browser mode。 */
  public isBrowserModeActive(sessionId?: string): boolean {
    return !!this.getBrowserSiteContext(sessionId)
  }

  /** 结构化解析 active/execution root，供调用方明确区分语义来源。 */
  public resolveWorkspaceRootState(sessionId?: string): WorkspaceRootResolution {
    return resolveWorkspaceRootStateFromState(this.getCurrentState(sessionId))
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
    if (this.closing || this.deleting.has(sessionId) || !state?.activeRoot) return null

    const activeRoot = resolve(state.activeRoot)
    if (!state.roots.some((rootPath) => resolve(rootPath) === activeRoot)) return null

    return existsSync(activeRoot) ? activeRoot : null
  }

  /** 只判断已存在 session 是否仍注册指定 user root；不会创建新 session。 */
  public hasKnownUserRoot(sessionId: string, rootPath: string): boolean {
    const state = this.sessionStates.get(sessionId)
    if (this.closing || this.deleting.has(sessionId) || !state) return false

    const root = resolve(rootPath)
    return state.roots.some((candidate) => resolve(candidate) === root && existsSync(root))
  }

  /** 读取实际执行根；没有可用根时抛出用户可理解的错误。 */
  public getExecutionRootPath(sessionId?: string): string {
    const execution = this.resolveWorkspaceRootState(sessionId).executionRoot
    const executionRoot = execution.path
    if (!executionRoot) {
      throw userFacingError('VALIDATION', '当前没有激活的工作区。请先添加并选择工作区。', {
        key: 'errors.workspaceRoots.required',
      })
    }

    if (execution.source === 'system-workspace') mkdirSync(executionRoot, { recursive: true })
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

    return resolveRootOverridePath(state, trimmedPath)
  }

  /** 解析授权根：返回覆盖该路径的最具体已授权根。 */
  public resolveProjectAuthorizationRootPath(sessionId: string, path?: string): string {
    const state = this.getCurrentState(sessionId)
    const resolvedPath = this.resolveWorkspaceRootPath(sessionId, path)
    const candidates = [
      ...listMutationWorkspaceAuthorizationRoots(state),
      ...state.switchAuthorizedRoots,
      ...state.mutationAuthorizedRoots,
    ]
      .filter((candidate): candidate is string => !!candidate)
      .map((candidate) => resolve(candidate))
      .filter((candidate, index, allCandidates) => allCandidates.indexOf(candidate) === index)
      .filter((candidate) => isSameOrChild(candidate, resolvedPath))
      .sort((left, right) => right.length - left.length)

    // 候选根按路径长度降序，优先返回最具体的授权范围。
    return candidates[0] ?? resolvedPath
  }

  /** 判断路径是否位于隐藏系统工作区内。 */
  public isPathInSystemWorkspace(sessionId: string, path: string): boolean {
    const systemWorkspaceRoot = this.ensureSessionState(sessionId).systemWorkspaceRoot
    return !!systemWorkspaceRoot && isSameOrChild(systemWorkspaceRoot, resolve(path))
  }

  /** 找到覆盖某路径的最具体项目 root。 */
  public findProjectRootForPath(sessionId: string, path: string): Nullable<string> {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return toNullable(
      state.roots
        .map((rootPath) => resolve(rootPath))
        .filter((rootPath, index, allRoots) => allRoots.indexOf(rootPath) === index)
        .filter((rootPath) => isSameOrChild(rootPath, resolvedPath))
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
      hasWorkspaceAuthorizationInRoots(
        listProjectWorkspaceAuthorizationRoots(state),
        resolvedPath
      ) || state.switchAuthorizedRoots.some((rootPath) => isSameOrChild(rootPath, resolvedPath))
    )
  }

  /** 授权后续切换到某个工作区根。 */
  public grantWorkspaceSwitchAuthorization(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    state.switchAuthorizedRoots = mergeRoots(state.switchAuthorizedRoots, resolve(path))
  }

  /** 判断是否允许修改某个路径。 */
  public hasProjectMutationAuthorization(sessionId: string, path: string): boolean {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    return (
      hasWorkspaceAuthorizationInRoots(
        listMutationWorkspaceAuthorizationRoots(state),
        resolvedPath
      ) || state.mutationAuthorizedRoots.some((rootPath) => isSameOrChild(rootPath, resolvedPath))
    )
  }

  /** 授权后续修改某个工作区根。 */
  public grantProjectMutationAuthorization(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    state.mutationAuthorizedRoots = mergeRoots(state.mutationAuthorizedRoots, resolve(path))
  }

  /** 当前策略不允许任意访问 root 外路径；调用此方法会确保 session 状态存在。 */
  public canAccessOutsideRoot(sessionId?: string): boolean {
    this.getCurrentState(sessionId)
    return false
  }

  /** 列出公开项目 roots，并标注 active/removable/existence。 */
  public listRoots(sessionId?: string): WorkspaceRootEntry[] {
    const state = this.getCurrentState(sessionId)
    const explicitRoots = state.roots.map((path) => resolve(path))
    const activeRoot = state.activeRoot ? resolve(state.activeRoot) : null

    return explicitRoots.map((path) => ({
      path,
      active: path === activeRoot,
      exists: existsSync(path),
      removable: true,
      source: 'project',
    }))
  }

  /** 添加 root；默认设为 active，恢复持久化 roots 时可只注册不激活。 */
  public addRoot(
    sessionId: string,
    path: string,
    options: WorkspaceRootAddOptions = {}
  ): WorkspaceRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    const shouldActivate = options.activate ?? true
    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = mergeRoots(state.roots, resolvedPath)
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
  public removeRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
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
  public setActiveRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = mergeRoots(state.roots, resolvedPath)
    state.activeRoot = resolvedPath
    state.browserSiteContext = null
    this.syncScopedStateAfterRootMutation(sessionId, state)
    const roots = this.listRoots(sessionId)
    this.notifyProjectRootsChanged([sessionId])
    return roots
  }

  /** 切回当前成员的 scratch 执行目录。 */
  public setSystemWorkspaceActive(sessionId: string): WorkspaceRootEntry[] {
    const state = this.ensureSessionState(sessionId)
    state.activeRoot = null
    state.browserSiteContext = null
    this.syncScopedStateAfterRootMutation(sessionId, state)
    const roots = this.listRoots(sessionId)
    this.notifyProjectRootsChanged([sessionId])
    return roots
  }

  /** 同一删除共用回执；递归清理开始前封闭整个派生树的会话准入。 */
  public deleteSession(sessionId: string): Promise<void> {
    const pending = this.deleting.get(sessionId)
    if (pending) return pending
    this.assertAvailable()
    const completion = Promise.withResolvers<void>()
    this.deleting.set(sessionId, completion.promise)
    void this.deleteSessionTree(sessionId).then(
      () => {
        this.deleting.delete(sessionId)
        completion.resolve()
      },
      (error) => {
        this.deleting.delete(sessionId)
        completion.reject(error)
      }
    )
    return completion.promise
  }

  /** 退出时撤销作用域与订阅，等待已经开始的目录清理。用户文件按删除操作显式处理。 */
  public close(): Promise<void> {
    if (this.closing) return this.closing
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    this.contextStorage.disable()
    this.deleteListeners.clear()
    this.projectRootsListeners.clear()
    this.browserSiteListeners.clear()
    this.sessionStates.clear()
    this.childSessionIds.clear()
    this.parentSessionIds.clear()
    void Promise.allSettled(this.deleting.values()).then((results) => {
      const failures = rejectedReasons(results)
      if (failures.length)
        completion.reject(new AggregateError(failures, 'Workspace cleanup failed'))
      else completion.resolve()
    })
    return completion.promise
  }

  private async deleteSessionTree(sessionId: string): Promise<void> {
    const children = [...(this.childSessionIds.get(sessionId) ?? [])]
    this.childSessionIds.delete(sessionId)
    const childDeletions = children.map((child) => this.deleteSession(child))
    const notifications = [...this.deleteListeners].map((listener) =>
      Promise.resolve().then(() => listener(sessionId))
    )
    const results = await Promise.allSettled([...childDeletions, ...notifications])
    const failures = rejectedReasons(results)
    try {
      await rm(this.options.directories.sessionPath(sessionId), { recursive: true, force: true })
    } catch (error) {
      failures.push(error)
    } finally {
      this.detachFromParent(sessionId)
      this.sessionStates.delete(sessionId)
      this.notifyProjectRootsChanged([sessionId])
    }
    if (failures.length) throw new AggregateError(failures, 'Workspace session cleanup failed')
    try {
      this.options.onSessionDeleted?.(sessionId)
    } catch (error) {
      log.warn('Workspace deletion event failed', { sessionId, error })
    }
  }

  private assertAvailable(sessionId?: string): void {
    if (this.closing || (sessionId && this.deleting.has(sessionId)))
      throw userFacingError('ABORTED', '工作区会话正在关闭。', {
        key: 'errors.workspaceRoots.closing',
      })
  }

  private assertActiveState(state: WorkspaceSessionState): void {
    if (
      state.generation !== 0 &&
      this.sessionStates.get(state.sessionId)?.generation !== state.generation
    )
      throw userFacingError('ABORTED', '工作区执行作用域已经失效。', {
        key: 'errors.workspaceRoots.expiredScope',
      })
  }

  /** 优先使用 AsyncLocalStorage 当前状态，其次按 sessionId 查找，最后返回 detached 状态。 */
  private getCurrentState(sessionId?: string): WorkspaceSessionState {
    const contextState = this.contextStorage.getStore()
    if (contextState && (!sessionId || contextState.sessionId === sessionId)) {
      this.assertAvailable(contextState.sessionId)
      this.assertActiveState(contextState)
      return contextState
    }

    if (sessionId) return this.ensureSessionState(sessionId)

    this.assertAvailable()
    return createDetachedState()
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
    this.assertAvailable(sessionId)
    const scoped = this.contextStorage.getStore()
    if (scoped?.sessionId === sessionId) this.assertActiveState(scoped)
    const existingState = this.sessionStates.get(sessionId)
    if (existingState) return existingState

    const nextState: WorkspaceSessionState = {
      sessionId,
      generation: ++this.generation,
      agentSurfaceId: null,
      // system 执行根 = 成员目录下 workspace/ 分区；archive/（聊天存档）在执行根外，
      // 模型天然不可见，不再依赖保留名黑名单遮掩。目录惰性创建（首次作为执行根时）。
      systemWorkspaceRoot: this.options.directories.scratchPath(sessionId),
      roots: [],
      activeRoot: null,
      executionRootOverride: null,
      sandboxRootOverride: null,
      browserSiteContext: null,
      switchAuthorizedRoots: [],
      mutationAuthorizedRoots: [],
    }
    this.sessionStates.set(sessionId, nextState)
    return nextState
  }

  /** 移除指定 root 范围内的额外授权；注册 root 本身由 roots/branch state 动态提供。 */
  private revokeWorkspaceAuthorizationScope(state: WorkspaceSessionState, path: string): void {
    const resolvedPath = resolve(path)
    const keepOutsideScope = (rootPath: string): boolean =>
      !isSameOrChild(resolvedPath, resolve(rootPath))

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

  /**
   * 防止把 app 受管的成员会话容器（scratch/archive/browser 分区）当作普通项目 root 选择。
   * systemWorkspaceRoot = <member>/workspace，其父级即成员容器目录。
   */
  private assertRootPathIsSelectable(state: WorkspaceSessionState, resolvedPath: string): void {
    if (!state.systemWorkspaceRoot) return

    const memberContainerPath = dirname(resolve(state.systemWorkspaceRoot))
    if (isSameOrChild(memberContainerPath, resolvedPath)) {
      throw userFacingError('PERMISSION', 'app 受管的会话工作区目录不能作为项目工作区加入。', {
        key: 'errors.workspaceRoots.managedDirectory',
      })
    }
  }

  /** 根据 URL 生成按站点分格的浏览器工作区。 */
  private createBrowserSiteContext(url: string): BrowserSiteContext {
    const normalizedUrl = browserAddress.resolveSearchOrNavigationInput(
      url,
      this.options.getBrowserSearchEngine?.()
    )
    if (!normalizedUrl) {
      throw userFacingError('VALIDATION', '浏览器网站 URL 不能为空。', {
        key: 'errors.workspaceRoots.emptySite',
      })
    }

    return {
      url: normalizedUrl,
      workspaceRoot: this.options.directories.browserPath(normalizedUrl),
    }
  }
}
