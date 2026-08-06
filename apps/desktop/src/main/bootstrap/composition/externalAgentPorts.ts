import { isPresent, toNullable } from '@velaros-ai/core'
import { app } from 'electron'

import type { CloudAccountService } from '../../account/CloudAccountService'
import type {
  BridgeHostIdentityPort,
  ProviderWorkspacePort,
} from '../../external-agent/ExternalAgentHostPorts'
import { webAgentBridgeArtifactStore } from '../../storage/resources/WebAgentBridgeArtifactStore'
import { InstalledDesktopUpdateChannel } from '../../updates/InstalledUpdateChannel'
import { resolveApplicationEdition } from '../ApplicationIdentity'
import type { WorkspaceRuntime } from '../RuntimeTypes'

/**
 * 工作区端口的 Desktop 实现。
 *
 * 端口适配，不是领域逻辑：目标枚举、去重与绑定语义都留在 `ProviderWorkspaceCatalog`，
 * 这里只把 `WorkspaceRootService` 的七个动词翻成端口的三个。
 */
export function createProviderWorkspacePort(
  workspaceRuntime: WorkspaceRuntime
): ProviderWorkspacePort {
  const roots = workspaceRuntime.workspaceRootService
  return {
    listSessions: () =>
      roots.listSessionIds().map((sessionId) => ({
        sessionId,
        activeProjectRootPath: toNullable(roots.getKnownActiveProjectRootPath(sessionId)),
        browserSiteUrl: toNullable(roots.getBrowserSiteContext(sessionId)?.url),
      })),
    release: async (sessionId) => {
      // 重绑前清旧授权根是尽力而为：会话本来就可能不存在，缺失不是错误。
      await roots
        .deleteSession(sessionId)
        .catch(() => undefined /* arch-guard:silent-catch-ok 清理尽力而为 */)
    },
    activate: (sessionId, activation) => {
      switch (activation.kind) {
        case 'project':
          roots.addRoot(sessionId, activation.rootPath, { activate: true })
          return
        case 'browser-site':
          roots.enterBrowserSiteContext(sessionId, activation.url)
          return
        case 'system':
          roots.setSystemWorkspaceActive(sessionId)
      }
    },
  }
}

/**
 * 身份/可用性端口的 Desktop 实现。
 *
 * 「能不能用」的三个来源在这里合流：账号 entitlement（`getWebAgentBridgeAccess`）、插件是否
 * 装了（artifact store）、以及云端授权动作。桥那边只看到一个 `isAvailable()`。
 */
export function createBridgeHostIdentityPort(deps: {
  cloudAccountService: CloudAccountService
  getWebAgentBridgeAccess: () => boolean
}): BridgeHostIdentityPort {
  return {
    isAvailable: () =>
      deps.getWebAgentBridgeAccess() && isPresent(webAgentBridgeArtifactStore.resolve()),
    authorizeAccess: async () => {
      await deps.cloudAccountService.authorizeWebAgentBridge()
    },
    resolveExtensionRoot: () =>
      toNullable(webAgentBridgeArtifactStore.resolve()?.extensionRoot),
    appVersion: app.getVersion(),
    appEdition: resolveApplicationEdition(app.isPackaged, InstalledDesktopUpdateChannel),
  }
}
