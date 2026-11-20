import { join } from 'node:path'

import { WorkspaceRootService } from '../../application/services/WorkspaceRootService'
import type { WorkspaceRootServiceOptions } from '../../domain/types/WorkspacesTypes'

import { storagePathService } from './SharedResources'

/**
 * 会话的工作区根目录与目录约定。
 *
 * 文件读写、命令和项目能力由主聊天的 Platform 会话自己持有；这里只登记会话绑定的根目录，
 * 以及成员会话与 scratch 目录。空间概览里的浏览器站点由浏览器服务给。
 */
function createWorkspaceRootService(
  options: Pick<WorkspaceRootServiceOptions, 'onSessionDeleted' | 'browserSite'> = {}
): WorkspaceRootService {
  return new WorkspaceRootService({
    onSessionDeleted: options.onSessionDeleted,
    browserSite: options.browserSite,
    directories: {
      recentProjectsPath: join(storagePathService.getConfigDir(), 'recent-projects.json'),
      sessionPath: (sessionId) => storagePathService.getSessionPath(sessionId),
      scratchPath: (sessionId) => storagePathService.getSessionScratchPath(sessionId),
    },
  })
}

export { createWorkspaceRootService }
