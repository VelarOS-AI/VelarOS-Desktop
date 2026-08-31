import type {
  BridgeHostIdentityPort,
  ProviderWorkspacePort,
} from '@mods/web-agent-bridge/main/runtime/ExternalAgentHostPorts'
import { webAgentBridgeModArtifactStore } from '@mods/web-agent-bridge/main/WebAgentBridgeModArtifactStore'
import { isPresent, toNullable } from '@velaros-ai/core'
import { app } from 'electron'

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
 * 可用性同时受轻量宿主适配器与 ChatGPT 插件约束；扩展资源缺席或插件被停用时能力关闭。
 */
export function createBridgeHostIdentityPort(deps: {
  isModActive: () => boolean
}): BridgeHostIdentityPort {
  return {
    isAvailable: () => deps.isModActive() && isPresent(webAgentBridgeModArtifactStore.resolve()),
    resolveExtensionRoot: () => toNullable(webAgentBridgeModArtifactStore.resolve()?.extensionRoot),
    appVersion: app.getVersion(),
    appEdition: resolveApplicationEdition(app.isPackaged, InstalledDesktopUpdateChannel),
  }
}
