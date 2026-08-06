import { isPresent, Log, toNullable } from '@velaros-ai/core'
import { app, dialog } from 'electron'

import type { CloudAccountService } from '../../account/CloudAccountService'
import type { ConfigService } from '../../config/Service'
import { ExternalAgentBridgeService } from '../../external-agent/ExternalAgentBridgeService'
import {
  bindProviderWorkspaceTarget,
  createProviderProjectWorkspaceTarget,
  resolveProviderWorkspaceTargets,
} from '../../external-agent/ProviderWorkspaceCatalog'
import { WebConversationToolService } from '../../external-agent/WebConversationToolService'
import { ExternalAgentBridgeCredentialStore } from '../../storage/external-agent/ExternalAgentBridgeCredentialStore'
import { webAgentBridgeArtifactStore } from '../../storage/resources/WebAgentBridgeArtifactStore'
import type { ToolRegistry } from '../../tools/ToolRegistry'
import { InstalledDesktopUpdateChannel } from '../../updates/InstalledUpdateChannel'
import { resolveApplicationEdition } from '../ApplicationIdentity'
import type {
  ExecutionRuntime,
  KnowledgeRuntime,
  ResolvedMemoryRuntime,
  SystemRuntime,
  WorkspaceRuntime,
} from '../RuntimeTypes'

import { createWebConversationSessionPort } from './webConversationSession'

/**
 * 外部网页模型 loopback 桥：web 会话工具目录/执行 + 扩展安装桥。
 *
 * `webConversationToolService` 由桥服务内部消费（目录解析/工具执行/会话清理），不进 bundle。
 */
export function assembleExternalAgent(deps: {
  executionRuntime: ExecutionRuntime
  toolRegistry: ToolRegistry
  configService: ConfigService
  memoryRuntime: ResolvedMemoryRuntime
  knowledgeRuntime: KnowledgeRuntime
  systemRuntime: SystemRuntime
  workspaceRuntime: WorkspaceRuntime
  cloudAccountService: CloudAccountService
  getWebAgentBridgeAccess: () => boolean
}) {
  const {
    executionRuntime,
    toolRegistry,
    configService,
    memoryRuntime,
    knowledgeRuntime,
    systemRuntime,
    workspaceRuntime,
    cloudAccountService,
    getWebAgentBridgeAccess,
  } = deps
  const webConversationToolService = new WebConversationToolService({
    sessionPort: createWebConversationSessionPort({
      executionRuntime,
      toolRegistry,
      configService,
      memoryRuntime,
      knowledgeRuntime,
      systemRuntime,
      workspaceRuntime,
    }),
    toolRegistry,
  })
  const externalAgentBridgeService = new ExternalAgentBridgeService({
    isAvailable: () =>
      getWebAgentBridgeAccess() && isPresent(webAgentBridgeArtifactStore.resolve()),
    authorizeAccess: async () => {
      await cloudAccountService.authorizeWebAgentBridge()
    },
    resolveExtensionRoot: () => toNullable(webAgentBridgeArtifactStore.resolve()?.extensionRoot),
    credentialStore: new ExternalAgentBridgeCredentialStore(),
    appVersion: app.getVersion(),
    appEdition: resolveApplicationEdition(app.isPackaged, InstalledDesktopUpdateChannel),
    resolveWebConversationToolCatalog: async ({ sessionId, workspaceSpace, readOnly }) =>
      webConversationToolService.resolveCatalog(sessionId, workspaceSpace, readOnly),
    executeWebConversationTool: (input) => webConversationToolService.execute(input),
    resolveProviderWorkspaceTargets: () =>
      resolveProviderWorkspaceTargets(workspaceRuntime.workspaceRootService),
    pickProviderProjectWorkspace: async () => {
      const result = await dialog.showOpenDialog({
        title: '选择项目工作区',
        properties: ['openDirectory', 'createDirectory'],
      })
      const rootPath = result.canceled ? null : toNullable(result.filePaths[0])
      return rootPath ? createProviderProjectWorkspaceTarget(rootPath) : null
    },
    bindProviderWorkspaceTarget: ({ sessionId, target }) =>
      bindProviderWorkspaceTarget(workspaceRuntime.workspaceRootService, sessionId, target),
    disposeWebConversationToolSession: (sessionId) => {
      webConversationToolService.disposeSession(sessionId)
      void workspaceRuntime.workspaceRootService.deleteSession(sessionId).catch((error) => {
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
