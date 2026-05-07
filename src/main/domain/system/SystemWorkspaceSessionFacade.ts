import type { SystemIntegrationDescriptor, SystemOverview, WorkspaceRootEntry } from '@shared/types'
import type { WorkspaceRootService } from '../workspace'

class SystemWorkspaceSessionFacade {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  getOverview(sessionId: string, providers: SystemIntegrationDescriptor[]): SystemOverview {
    return {
      providers,
      workspaceRoots: this.workspaceRootService.listRoots(sessionId),
      activeWorkspaceRoot: this.workspaceRootService.getActiveRootPath(sessionId),
      browserSiteContext: this.workspaceRootService.getBrowserSiteContext(sessionId),
    }
  }

  getDevelopmentWorkspaceRoot(): string | null {
    return process.env.NODE_ENV === 'development' ? process.cwd() : null
  }

  listWorkspaceRoots(sessionId: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.listRoots(sessionId)
  }

  addWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.addRoot(sessionId, path)
  }

  removeWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.removeRoot(sessionId, path)
  }

  setActiveWorkspaceRoot(sessionId: string, path: string): WorkspaceRootEntry[] {
    return this.workspaceRootService.setActiveRoot(sessionId, path)
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.workspaceRootService.deleteSession(sessionId)
  }
}

export { SystemWorkspaceSessionFacade }
