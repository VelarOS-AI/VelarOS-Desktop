import { ExternalAgentBridgeService } from '@mods/web-agent-bridge/main/runtime/ExternalAgentBridgeService'
import type {
  BridgeHostIdentityPort,
  ProviderWorkspacePort,
} from '@mods/web-agent-bridge/main/runtime/ExternalAgentHostPorts'
import {
  bindProviderWorkspaceTarget,
  createProviderProjectWorkspaceTarget,
  resolveProviderWorkspaceTargets,
} from '@mods/web-agent-bridge/main/runtime/ProviderWorkspaceCatalog'
import type { WebConversationSessionPort } from '@mods/web-agent-bridge/main/runtime/WebConversationSessionPort'
import { WebConversationToolService } from '@mods/web-agent-bridge/main/runtime/WebConversationToolService'
import { ExternalAgentBridgeCredentialStore } from '@mods/web-agent-bridge/main/storage/ExternalAgentBridgeCredentialStore'
import { Log, toNullable } from '@velaros-ai/core'
import { dialog } from 'electron'

import type { ToolRegistry } from '../../tools/ToolRegistry'

/**
 * 外部网页模型 loopback 桥：web 会话工具目录/执行 + 扩展安装桥。
 *
 * **装配面不再点名任何宿主运行时**——三个端口就是这座桥对 Desktop 的全部要求（会话执行面 /
 * 工作区目标 / 身份可用性），加上一个结构化工具注册表。原先这里是 9 个运行时，其中五个一个
 * 动词都没有，只是 `buildToolContext` 的入参借道透传。
 *
 * 唯一剩下的 Electron 直用是目录选择器：它是宿主 UI 能力，没有别处可去。
 *
 * `webConversationToolService` 由桥服务内部消费（目录解析/工具执行/会话清理），不进 bundle。
 */
export function assembleExternalAgent(deps: {
  sessionPort: WebConversationSessionPort
  workspacePort: ProviderWorkspacePort
  identityPort: BridgeHostIdentityPort
  toolRegistry: ToolRegistry
}) {
  const { sessionPort, workspacePort, identityPort, toolRegistry } = deps
  const webConversationToolService = new WebConversationToolService({
    sessionPort,
    toolRegistry,
  })
  const externalAgentBridgeService = new ExternalAgentBridgeService({
    isAvailable: () => identityPort.isAvailable(),
    resolveExtensionRoot: () => identityPort.resolveExtensionRoot(),
    credentialStore: new ExternalAgentBridgeCredentialStore(),
    appVersion: identityPort.appVersion,
    appEdition: identityPort.appEdition,
    resolveWebConversationToolCatalog: async ({ sessionId, workspaceSpace, readOnly }) =>
      webConversationToolService.resolveCatalog(sessionId, workspaceSpace, readOnly),
    executeWebConversationTool: (input) => webConversationToolService.execute(input),
    resolveProviderWorkspaceTargets: () => resolveProviderWorkspaceTargets(workspacePort),
    pickProviderProjectWorkspace: async () => {
      const result = await dialog.showOpenDialog({
        title: '选择项目工作区',
        properties: ['openDirectory', 'createDirectory'],
      })
      const rootPath = result.canceled ? null : toNullable(result.filePaths[0])
      return rootPath ? createProviderProjectWorkspaceTarget(rootPath) : null
    },
    bindProviderWorkspaceTarget: ({ sessionId, target }) =>
      bindProviderWorkspaceTarget(workspacePort, sessionId, target),
    disposeWebConversationToolSession: (sessionId) => {
      webConversationToolService.disposeSession(sessionId)
      void workspacePort.release(sessionId).catch((error) => {
        Log.tag('ExternalAgentBridge').debug('清理官网 Kernel 工作区失败', {
          error,
          sessionId,
        })
      })
    },
    disposeWebConversationTools: () => webConversationToolService.dispose(),
  })
  void externalAgentBridgeService.initialize().catch((error) => {
    Log.tag('ExternalAgentBridge').warn('网页 Agent 桥启动失败', error)
  })
  return { externalAgentBridgeService }
}
