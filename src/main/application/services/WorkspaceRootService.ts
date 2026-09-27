import { existsSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'

import type { DesktopSpaceOverview } from '@velaros/ipc'

import { Log, toNullable } from '@velaros-ai/core'

import { userFacingError } from '@shared/errors/UserFacingError'

import { isSameOrChild, mergeRoots } from '../../domain/rules/WorkspacesRules'
import type {
  ProjectRootsListener,
  WorkspaceRootAddOptions,
  WorkspaceRootServiceOptions,
  WorkspaceSessionState,
} from '../../domain/types/WorkspacesTypes'
import { rejectedReasons } from '../../utils/async'

const log = Log.tag('WorkspaceRootService')

/** 成员会话登记的项目根与执行目录；文件、命令等能力由 Platform 会话自己持有。 */
export interface WorkspaceRootServiceApi {
  getOverview(sessionId: string): DesktopSpaceOverview
  addProjectRootsListener(listener: ProjectRootsListener): () => void
  getActiveRootPath(sessionId: string): Nullable<string>
  getKnownActiveProjectRootPath(sessionId: string): Nullable<string>
  hasKnownUserRoot(sessionId: string, rootPath: string): boolean
  getExecutionRootPath(sessionId: string): string
  resolveWorkspaceRootPath(sessionId: string, path?: string): string
  addRoot(sessionId: string, path: string, options?: WorkspaceRootAddOptions): void
  removeRoot(sessionId: string, path: string): void
  setSystemWorkspaceActive(sessionId: string): void
  deleteSession(sessionId: string): Promise<void>
  close(): Promise<void>
}

export class WorkspaceRootService implements WorkspaceRootServiceApi {
  /** 所有会话的工作区状态。 */
  private readonly sessionStates = new Map<string, WorkspaceSessionState>()
  /** 根目录集合变化时通知（例如启动/刷新 FS watcher）。 */
  private readonly projectRootsListeners = new Set<ProjectRootsListener>()
  private readonly deleting = new Map<string, Promise<void>>()
  private closing?: Promise<void>

  constructor(private readonly options: WorkspaceRootServiceOptions) {}

  /** 工作区概览：项目根取自会话绑定状态，浏览器站点取自浏览器服务。 */
  public getOverview(sessionId: string): DesktopSpaceOverview {
    const state = this.ensureSessionState(sessionId)
    return {
      projectRoots: state.roots.map((path) => ({
        path,
        active: path === state.activeRoot,
        exists: existsSync(path),
        removable: true,
        source: 'project',
      })),
      activeProjectRoot: state.activeRoot,
      browserSiteContext: toNullable(this.options.browserSite?.(sessionId)),
    }
  }

  /** 监听 workspace roots/active root 变更（添加、移除、切换活动根）。 */
  public addProjectRootsListener(listener: ProjectRootsListener): () => void {
    this.assertAvailable()
    this.projectRootsListeners.add(listener)
    return () => this.projectRootsListeners.delete(listener)
  }

  private notifyProjectRootsChanged(sessionId: string): void {
    if (this.closing) return
    for (const listener of this.projectRootsListeners) {
      try {
        listener({ sessionIds: [sessionId] })
      } catch (error) {
        log.debug('workspace roots listener failed', { error })
        // 监听器失败不能影响工作区根目录变更。
      }
    }
  }

  /** 读取当前活动项目根；没有项目根时返回 null。 */
  public getActiveRootPath(sessionId: string): Nullable<string> {
    return this.ensureSessionState(sessionId).activeRoot
  }

  /** 只读取已存在 session 的 active 项目 root；不会因 watcher 查询而创建新 session。 */
  public getKnownActiveProjectRootPath(sessionId: string): Nullable<string> {
    const state = this.sessionStates.get(sessionId)
    if (this.closing || this.deleting.has(sessionId) || !state?.activeRoot) return null
    return existsSync(state.activeRoot) ? state.activeRoot : null
  }

  /** 只判断已存在 session 是否仍注册指定 user root；不会创建新 session。 */
  public hasKnownUserRoot(sessionId: string, rootPath: string): boolean {
    const state = this.sessionStates.get(sessionId)
    if (this.closing || this.deleting.has(sessionId) || !state) return false

    const root = resolve(rootPath)
    return state.roots.includes(root) && existsSync(root)
  }

  /** 实际执行根：活动项目根，没有时是成员的 scratch 目录。 */
  public getExecutionRootPath(sessionId: string): string {
    const state = this.ensureSessionState(sessionId)
    // scratch 执行根惰性物化：会话状态只记路径，第一次真正作为执行根时才建目录。
    if (!state.activeRoot) mkdirSync(state.systemWorkspaceRoot, { recursive: true })
    return state.activeRoot ?? state.systemWorkspaceRoot
  }

  /** 把传入的路径解析成绝对路径：相对路径以执行根为基准，空路径就是执行根。 */
  public resolveWorkspaceRootPath(sessionId: string, path?: string): string {
    const trimmedPath = path?.trim()
    if (!trimmedPath) return this.getExecutionRootPath(sessionId)

    const state = this.ensureSessionState(sessionId)
    return resolve(state.activeRoot ?? state.systemWorkspaceRoot, trimmedPath)
  }

  /** 添加 root；默认设为 active，恢复持久化 roots 时可只注册不激活。 */
  public addRoot(sessionId: string, path: string, options: WorkspaceRootAddOptions = {}): void {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    this.assertRootPathIsSelectable(state, resolvedPath)
    state.roots = mergeRoots(state.roots, resolvedPath)
    if (options.activate ?? true) state.activeRoot = resolvedPath
    this.notifyProjectRootsChanged(sessionId)
  }

  /** 移除项目 root；如果它正处于 active，则回退到下一个项目 root。 */
  public removeRoot(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    state.roots = state.roots.filter((rootPath) => rootPath !== resolvedPath)
    if (state.activeRoot === resolvedPath) state.activeRoot = toNullable(state.roots[0])
    this.notifyProjectRootsChanged(sessionId)
  }

  /** 切回当前成员的 scratch 执行目录。 */
  public setSystemWorkspaceActive(sessionId: string): void {
    this.ensureSessionState(sessionId).activeRoot = null
    this.notifyProjectRootsChanged(sessionId)
  }

  /** 同一删除共用回执；删除开始即封闭该会话的准入，用户的项目目录不动。 */
  public deleteSession(sessionId: string): Promise<void> {
    const pending = this.deleting.get(sessionId)
    if (pending) return pending
    this.assertAvailable()
    const deletion = this.removeSessionStorage(sessionId).finally(() =>
      this.deleting.delete(sessionId)
    )
    this.deleting.set(sessionId, deletion)
    return deletion
  }

  /** 退出时撤销状态与订阅，等待已经开始的目录清理。用户文件按删除操作显式处理。 */
  public close(): Promise<void> {
    if (this.closing) return this.closing
    this.closing = Promise.allSettled(this.deleting.values()).then((results) => {
      const failures = rejectedReasons(results)
      if (failures.length) throw new AggregateError(failures, 'Workspace cleanup failed')
    })
    this.projectRootsListeners.clear()
    this.sessionStates.clear()
    return this.closing
  }

  private async removeSessionStorage(sessionId: string): Promise<void> {
    try {
      await rm(this.options.directories.sessionPath(sessionId), { recursive: true, force: true })
    } finally {
      this.sessionStates.delete(sessionId)
      this.notifyProjectRootsChanged(sessionId)
    }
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

  /** 确保 session 状态存在；普通 session 只默认拥有应用管理的隐藏系统工作区。 */
  private ensureSessionState(sessionId: string): WorkspaceSessionState {
    this.assertAvailable(sessionId)
    const existingState = this.sessionStates.get(sessionId)
    if (existingState) return existingState

    const nextState: WorkspaceSessionState = {
      // system 执行根 = 成员目录下 workspace/ 分区；archive/（聊天存档）在执行根外，
      // 模型天然不可见，不再依赖保留名黑名单遮掩。目录惰性创建（首次作为执行根时）。
      systemWorkspaceRoot: this.options.directories.scratchPath(sessionId),
      roots: [],
      activeRoot: null,
    }
    this.sessionStates.set(sessionId, nextState)
    return nextState
  }

  /**
   * 防止把 app 受管的成员会话容器（scratch/archive 分区）当作普通项目 root 选择。
   * systemWorkspaceRoot = <member>/workspace，其父级即成员容器目录。
   */
  private assertRootPathIsSelectable(state: WorkspaceSessionState, resolvedPath: string): void {
    if (isSameOrChild(dirname(state.systemWorkspaceRoot), resolvedPath)) {
      throw userFacingError('PERMISSION', 'app 受管的会话工作区目录不能作为项目工作区加入。', {
        key: 'errors.workspaceRoots.managedDirectory',
      })
    }
  }
}
