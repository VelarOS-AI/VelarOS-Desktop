import { ExecutionEventBus } from '@velaros-ai/agent'
import { isPresent, Log, toNullable, toOptional } from '@velaros-ai/core'
import { app, dialog } from 'electron'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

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
    contextHelper: executionRuntime.contextHelper,
    primaryAgentProfile: executionRuntime.primaryAgentProfile,
    toolRegistry,
    configService,
    memoryDomainService: memoryRuntime.memoryDomainService,
    memoryStoreBackend: memoryRuntime.memoryStoreBackend,
    knowledgeDomainService: knowledgeRuntime.knowledgeDomainService,
    systemDomainService: systemRuntime.systemDomainService,
    workspaceRootService: workspaceRuntime.workspaceRootService,
    workspaceDomainService: workspaceRuntime.workspaceDomainService,
    workspaceKernelRegistry: workspaceRuntime.workspaceKernelRegistry,
    browserRuntime: executionRuntime.browserRuntime,
    dispatchSubAgent: (input, parentCtx) => {
      const selection = configService.systemConfig.auxiliaryModels.webAgentDispatch
      const chatConfig =
        selection.provider === 'chat-config'
          ? configService.chatConfig
          : executionRuntime.resolveExecutionChatConfig(
              configService.chatConfig,
              configService.systemConfig,
              {
                provider: selection.provider,
                model: selection.model,
              }
            )
      const automatic = selection.provider === 'chat-config'
      return executionRuntime.subAgentDispatcher.dispatch({
        input: {
          ...input,
          // 官网不能越过 Desktop 设置指定子 Agent 模型。Auto 清空模型覆盖并保留团队路由；
          // 显式选择时则强制使用设置里的模型。
          model: automatic ? undefined : toOptional(chatConfig.model),
          mode: 'sync',
        },
        parentCtx,
        events: ExecutionEventBus.noop(),
        config: {
          modelSelection: {
            provider: chatConfig.provider,
            model: chatConfig.model,
            apiKey: chatConfig.apiKey,
            baseURL: chatConfig.baseURL,
          },
          sessionId: parentCtx.sessionId,
          scope: WorkspaceSpaceKind.Project,
          agentSurfaceId: 'chat',
          thinkingDepth: configService.systemConfig.thinkingDepth,
        },
      })
    },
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
