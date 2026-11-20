import { existsSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { resolve } from 'node:path'

import type { DesktopSpaceOverview } from '@velaros/ipc'

import { Log, toNullable } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

import { isSameOrChild, mergeRoots } from '../../domain/rules/WorkspacesRules'
import type {
  ProjectRootsListener,
  WorkspaceRootAddOptions,
  WorkspaceRootServiceOptions,
  WorkspaceSessionState,
} from '../../domain/types/WorkspacesTypes'
import { ConversationResourceStore } from '../../infrastructure/storage/ConversationResourceStore'
import { RecentProjectStore } from '../../infrastructure/storage/RecentProjectStore'
import { rejectedReasons } from '../../utils/async'

const log = Log.tag('WorkspaceRootService')

/** 成员会话登记的项目根与执行目录；文件、命令等能力由 Platform 会话自己持有。 */
export interface WorkspaceRootServiceApi {
  listRecentProjects(): string[]
  getOverview(sessionId: string): DesktopSpaceOverview
  addProjectRootsListener(listener: ProjectRootsListener): () => void
  getActiveRootPath(sessionId: string): Nullable<string>
  getKnownActiveProjectRootPath(sessionId: string): Nullable<string>
  hasKnownUserRoot(sessionId: string, rootPath: string): boolean
  getExecutionRootPath(sessionId: string): string
  resolveWorkspaceRootPath(sessionId: string, path?: string): string
  addRoot(sessionId: string, path: string, options?: WorkspaceRootAddOptions): void
  removeRoot(sessionId: string, path: string): void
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
  private readonly resources: ConversationResourceStore
  private readonly recentProjects: RecentProjectStore

  constructor(private readonly options: WorkspaceRootServiceOptions) {
    this.resources = new ConversationResourceStore(options.directories.sessionPath)
    this.recentProjects = new RecentProjectStore(options.directories.recentProjectsPath)
  }

  public listRecentProjects(): string[] {
    this.assertAvailable()
    return this.recentProjects.list()
  }

  /** 工作区概览：项目根取自会话绑定状态，浏览器站点取自浏览器服务。 */
  public getOverview(sessionId: string): DesktopSpaceOverview {
    const state = this.ensureSessionState(sessionId)
    return {
      projectRoots: state.roots.map((path) => ({
        path,
        active: path === state.activeRoot,
        exists: existsSync(path),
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

  /** 执行根固定为会话受管目录；项目选择只影响展示与差异范围。 */
  public getExecutionRootPath(sessionId: string): string {
    this.assertAvailable(sessionId)
    const executionRoot = this.options.directories.scratchPath(sessionId)
    mkdirSync(executionRoot, { recursive: true })
    return executionRoot
  }

  /** 把传入的路径解析成绝对路径：相对路径以执行根为基准，空路径就是执行根。 */
  public resolveWorkspaceRootPath(sessionId: string, path?: string): string {
    const trimmedPath = path?.trim()
    if (!trimmedPath) return this.getExecutionRootPath(sessionId)

    this.assertAvailable(sessionId)
    return resolve(this.options.directories.scratchPath(sessionId), trimmedPath)
  }

  /** 添加 root；默认设为 active，恢复持久化 roots 时可只注册不激活。 */
  public addRoot(sessionId: string, path: string, options: WorkspaceRootAddOptions = {}): void {
    const state = this.ensureSessionState(sessionId)
    const resolvedPath = resolve(path)
    this.assertRootPathIsSelectable(sessionId, resolvedPath)
    this.saveRoots(sessionId, {
      ...state,
      roots: mergeRoots(state.roots, resolvedPath),
      activeRoot: (options.activate ?? true) ? resolvedPath : state.activeRoot,
    })
    if (options.activate ?? true) {
      try {
        this.recentProjects.remember(resolvedPath)
      } catch (error) {
        log.caught('记录最近项目失败', error)
      }
    }
  }

  public removeRoot(sessionId: string, path: string): void {
    const state = this.ensureSessionState(sessionId)
    const root = resolve(path)
    this.saveRoots(sessionId, {
      ...state,
      roots: state.roots.filter((entry) => entry !== root),
      activeRoot: state.activeRoot === root ? null : state.activeRoot,
    })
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

  /** 读取会话资源；未绑定项目时仍保留固定的基础执行目录。 */
  private ensureSessionState(sessionId: string): WorkspaceSessionState {
    this.assertAvailable(sessionId)
    const existingState = this.sessionStates.get(sessionId)
    if (existingState) return existingState

    const resources = this.resources.read(sessionId)
    const nextState: WorkspaceSessionState = {
      roots: resources.projectRoots,
      activeRoot: resources.activeProjectRoot,
    }
    this.sessionStates.set(sessionId, nextState)
    return nextState
  }

  private saveRoots(sessionId: string, state: WorkspaceSessionState): void {
    this.resources.write(sessionId, {
      projectRoots: state.roots,
      activeProjectRoot: state.activeRoot,
    })
    this.sessionStates.set(sessionId, state)
    this.notifyProjectRootsChanged(sessionId)
  }

  /**
   * 产品会话目录包含执行数据与聊天存档，不能注册为普通项目。
   */
  private assertRootPathIsSelectable(sessionId: string, resolvedPath: string): void {
    if (isSameOrChild(this.options.directories.sessionPath(sessionId), resolvedPath)) {
      throw userFacingError('PERMISSION', 'app 受管的会话工作区目录不能作为项目工作区加入。', {
        key: 'errors.workspaceRoots.managedDirectory',
      })
    }
  }
}
