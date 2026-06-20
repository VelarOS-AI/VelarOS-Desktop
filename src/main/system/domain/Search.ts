import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'

import type { SystemGlobalSearchOptions, SystemGlobalSearchResult } from '@velaros/core/types'

import type { WorkspaceRootService } from '../../workspace/domain'
import type { SystemSearchStore } from '../storage/SearchStore'

/**
 * 系统全局搜索分析器。
 *
 * 负责把用户传入的 rootPath 解析到绝对路径，再交给 SystemSearchStore 执行搜索。
 * 省略或传入相对 rootPath 时会以当前活动工作区为基准；
 * 没有活动工作区时才以用户 home 为基准。
 */
class GlobalSearchAnalyzer {
  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly systemSearchStore: SystemSearchStore
  ) {}

  /** 全局搜索入口。 */
  public async globalSearch(
    sessionId: string,
    options: SystemGlobalSearchOptions,
    abortSignal?: AbortSignal
  ): Promise<SystemGlobalSearchResult> {
    abortSignal?.throwIfAborted()
    const rootPath = this.resolveGlobalSearchRoot(sessionId, options.rootPath)
    return this.systemSearchStore.search(
      {
        ...options,
        rootPath,
      },
      abortSignal
    )
  }

  /** 解析搜索根目录。 */
  private resolveGlobalSearchRoot(sessionId: string, rootPath?: string): string {
    if (rootPath?.trim()) {
      if (isAbsolute(rootPath)) return resolve(rootPath)

      const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
      const baseRoot = activeRoot ?? homedir()
      return resolve(baseRoot, rootPath)
    }

    return resolve(this.workspaceRootService.getActiveRootPath(sessionId) ?? homedir())
  }
}

export { GlobalSearchAnalyzer, GlobalSearchAnalyzer as SystemGlobalSearchAnalyzer }
