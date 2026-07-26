import type { SystemIntegrationDescriptor, SystemOverview } from '@velaros-ai/system-tools'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace'

import type { SystemWorkspaceRootScope } from '@velaros/ipc'
import type { SystemWorkspaceRootAddOptions } from '@velaros/ipc'

import { env } from '../../EnvSchema'
import type { WorkspaceRootService } from '../../workspace/domain'

/**
 * 系统工作区会话门面。
 *
 * 负责把 WorkspaceRootService 的 session/root 状态包装成系统总览需要的结构，
 * 并提供增删改当前活动工作区根的入口。
 */
class WorkspaceSessions {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  /** 构造系统 overview 中和 workspace/session 相关的部分。 */
  public getOverview(sessionId: string, providers: SystemIntegrationDescriptor[]): SystemOverview {
    const workspaceRoots = this.workspaceRootService.listRoots(sessionId)
    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    const activeProjectRoot =
      this.workspaceRootService.getActiveRootKind(sessionId) === 'project' ? activeRoot : null

    return {
      providers,
      workspaceRoots,
      activeWorkspaceRoot: activeProjectRoot,
      browserSiteContext: this.workspaceRootService.getBrowserSiteContext(sessionId),
    }
  }

  /** 开发环境下返回当前应用仓库根，生产环境不暴露。 */
  public getDevelopmentWorkspaceRoot(): Nullable<string> {
    return env.NODE_ENV === 'development' ? process.cwd() : null
  }

  /** 列出 session 下所有 workspace roots。 */
  public listWorkspaceRoots(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.listRoots(sessionId)
  }

  /** 添加 workspace root。 */
  public addWorkspaceRoot(
    sessionId: string,
    path: string,
    options?: SystemWorkspaceRootAddOptions
  ): WorkspaceRootEntry[] {
    return this.workspaceRootService.addRoot(sessionId, path, options)
  }

  /** 移除 workspace root。 */
  public removeWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.removeRoot(sessionId, path)
  }

  /** 设置当前活动 workspace root。 */
  public setActiveWorkspaceRoot(
    sessionId: string,
    path: string,
    _scope: SystemWorkspaceRootScope = 'project'
  ): WorkspaceRootEntry[] {
    return this.workspaceRootService.setActiveRoot(sessionId, path)
  }

  /** 切回系统工作区；系统根保持隐藏，不写入 workspaceRoots。 */
  public setSystemWorkspaceActive(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.setSystemWorkspaceActive(sessionId)
  }

  /** 删除 session 关联的 root 和浏览器站点上下文。 */
  public async deleteSession(sessionId: string): Promise<void> {
    await this.workspaceRootService.deleteSession(sessionId)
  }
}

export { WorkspaceSessions }
