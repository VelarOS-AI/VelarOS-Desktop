import type { WorkspaceRootService } from '@mods/project/main/domain'
import type { ProjectRootEntry } from '@velaros-ai/project'

import type {
  DesktopIntegrationDescriptor,
  DesktopProjectRootAddOptions,
  DesktopProjectRootScope,
  DesktopSpaceOverview,
} from '@velaros/ipc'

import { env } from '../EnvSchema'

type DesktopSessionDeleteListener = (sessionId: string) => void | Promise<void>

/**
 * 系统工作区会话门面。
 *
 * 负责把 WorkspaceRootService 的 session/root 状态包装成系统总览需要的结构，
 * 并提供增删改当前活动工作区根的入口。
 */
class DesktopSpaceSessions {
  private readonly deleteListeners = new Set<DesktopSessionDeleteListener>()

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly listProviders: () => DesktopIntegrationDescriptor[]
  ) {}

  /** 构造系统 overview 中和 workspace/session 相关的部分。 */
  public getOverview(sessionId: string): DesktopSpaceOverview {
    const projectRoots = this.workspaceRootService.listRoots(sessionId)
    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    const activeProjectRoot =
      this.workspaceRootService.getActiveRootKind(sessionId) === 'project' ? activeRoot : null

    return {
      providers: this.listProviders(),
      projectRoots,
      activeProjectRoot,
      browserSiteContext: this.workspaceRootService.getBrowserSiteContext(sessionId),
    }
  }

  /** 开发环境下返回当前应用仓库根，生产环境不暴露。 */
  public getDevelopmentWorkspaceRoot(): Nullable<string> {
    return env.NODE_ENV === 'development' ? process.cwd() : null
  }

  /** 列出 session 下所有 workspace roots。 */
  public listProjectRoots(sessionId: string): ProjectRootEntry[] {
    return this.workspaceRootService.listRoots(sessionId)
  }

  /** 添加 workspace root。 */
  public addProjectRoot(
    sessionId: string,
    path: string,
    options?: DesktopProjectRootAddOptions
  ): ProjectRootEntry[] {
    return this.workspaceRootService.addRoot(sessionId, path, options)
  }

  /** 移除 workspace root。 */
  public removeProjectRoot(sessionId: string, path: string): ProjectRootEntry[] {
    return this.workspaceRootService.removeRoot(sessionId, path)
  }

  /** 设置当前活动 workspace root。 */
  public setActiveProjectRoot(
    sessionId: string,
    path: string,
    _scope: DesktopProjectRootScope = 'project'
  ): ProjectRootEntry[] {
    return this.workspaceRootService.setActiveRoot(sessionId, path)
  }

  /** 切回系统工作区；系统根保持隐藏，不写入 projectRoots。 */
  public setSystemWorkspaceActive(sessionId: string): ProjectRootEntry[] {
    return this.workspaceRootService.setSystemWorkspaceActive(sessionId)
  }

  /** 删除 session 关联的 root 和浏览器站点上下文。 */
  public async deleteSession(sessionId: string): Promise<void> {
    for (const listener of [...this.deleteListeners]) await listener(sessionId)
    await this.workspaceRootService.deleteSession(sessionId)
  }

  public addDeleteListener(listener: DesktopSessionDeleteListener): () => void {
    this.deleteListeners.add(listener)
    return () => this.deleteListeners.delete(listener)
  }
}

export { DesktopSpaceSessions }
