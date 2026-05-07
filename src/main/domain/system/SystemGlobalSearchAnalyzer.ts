import { homedir } from 'os'
import { isAbsolute, resolve } from 'path'
import type { SystemGlobalSearchOptions, SystemGlobalSearchResult } from '@shared/types'
import type { SystemSearchStore } from '../../storage/system/SystemSearchStore'
import type { WorkspaceRootService } from '../workspace'

class SystemGlobalSearchAnalyzer {
  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly systemSearchStore: SystemSearchStore
  ) {}

  async globalSearch(
    sessionId: string,
    options: SystemGlobalSearchOptions
  ): Promise<SystemGlobalSearchResult> {
    const rootPath = this.resolveGlobalSearchRoot(sessionId, options.rootPath)
    return this.systemSearchStore.search({
      ...options,
      rootPath,
    })
  }

  private resolveGlobalSearchRoot(sessionId: string, rootPath?: string): string {
    if (rootPath?.trim()) {
      if (isAbsolute(rootPath)) {
        return resolve(rootPath)
      }

      const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
      const baseRoot = activeRoot ?? homedir()
      return resolve(baseRoot, rootPath)
    }

    return resolve(homedir())
  }
}

export { SystemGlobalSearchAnalyzer }
