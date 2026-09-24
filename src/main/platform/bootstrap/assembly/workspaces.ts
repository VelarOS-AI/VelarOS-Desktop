import { WorkspaceRootService } from '../../application/services/WorkspaceRootService'
import type { ConfigStoreApi } from '../../application/state/ConfigStore'
import { storagePathService } from './SharedResources'

/**
 * 会话的工作区根目录与目录约定。
 *
 * 文件读写、命令和项目能力由主聊天的 Platform 会话自己持有；这里只登记会话绑定的根目录，
 * 以及产品侧的会话、草稿与站点目录。
 */
function createWorkspaceRootService(
  configStore: ConfigStoreApi,
  options: { onSessionDeleted?: (sessionId: string) => void } = {}
): WorkspaceRootService {
  return new WorkspaceRootService({
    onSessionDeleted: options.onSessionDeleted,
    getBrowserSearchEngine: () => configStore.store.browser.searchEngine,
    directories: {
      sessionPath: (sessionId) => storagePathService.getMemberSessionPath(sessionId),
      scratchPath: (sessionId) => storagePathService.getSessionScratchPath(sessionId),
      browserPath: (url) => storagePathService.getBrowserSiteWorkspaceDir(url),
    },
  })
}

export { createWorkspaceRootService }
