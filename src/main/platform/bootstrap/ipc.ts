import { createBrowserPreviewIpc } from '../adapters/ipc/BrowserPreviewIpc'
import { createAssistanceIpc } from '../adapters/ipc/AssistanceIpc'
import { createHistoryIpc } from '../adapters/ipc/HistoryIpc'
import { createAttachmentIpc } from '../adapters/ipc/AttachmentIpc'
import { createWorkspaceIpc } from '../adapters/ipc/WorkspaceIpc'
import {
  BundledDesktopModMainTrustPolicy,
  createDesktopModMainIpcAdapters,
} from '../../../mods/mainRegistry'
import { AgentEngineIpc } from '@agent-engines/main/runtime/Ipc'
import { findAgentEnginePluginContribution } from '@agent-engines/shared/pluginContributions'
import { createCloudAccountIpc } from '../adapters/ipc/CloudAccountIpc'
import { SkillIpc } from '../../agent/skills/Ipc'
import { ChatIpc } from '../adapters/ipc/ChatIpc'
import { createConfigIpc } from '../adapters/ipc/ConfigIpc'
import { createVelarHooksIpc } from '../adapters/ipc/VelarHooksIpc'
import { sessionAccess } from '../application/runtime/SessionAccess'
import { createIpcRegistry, type IpcRegistryApi } from '../adapters/ipc'
import { ModelIpc } from '../adapters/ipc/ModelIpc'
import { createDesktopUpdateIpc } from '../adapters/ipc/DesktopUpdateIpc'
import { createAppResourcePluginIpc } from '../adapters/ipc/AppResourcePluginIpc'
import { createSpeechIpc } from '../adapters/ipc/SpeechIpc'
import { createDesktopPermissionIpc } from '../adapters/ipc/DesktopPermissionIpc'
import { assemblePermissions } from './assembly/RendererIntegration'
import { createStorageIpc } from '../adapters/ipc/StorageIpc'
import { projectDirectoryStore } from './assembly/SharedResources'

import type { ServiceBundle } from './assembly/RuntimeTypes'

/** 组装业务适配器，并将生命周期交给 IPC 注册器。 */
export function createApplicationIpcRegistry(services: ServiceBundle): IpcRegistryApi {
  return createIpcRegistry({
    adapters: [
      createBrowserPreviewIpc(services.browserPreviewService),
      createAssistanceIpc(services.assistanceService),
      createHistoryIpc({
        service: services.historyService,
        state: services.chatStateStore,
        folders: services.chatFolderRegistryStore,
        payloads: services.chatPayloadStore,
        search: services.sessionSearchService,
      }),
      createAttachmentIpc(services.attachmentService),
      createWorkspaceIpc(services.workspaceRootService, (sessionId) =>
        services.browserService.leaveBrowserSite(sessionId)
      ),
      createDesktopUpdateIpc(services.desktopUpdateService),
      createCloudAccountIpc(services.cloudAccountService),
      createConfigIpc(services.configService),
      createStorageIpc(projectDirectoryStore),
      createAppResourcePluginIpc(
        services.appResourcePluginService,
        services.appResourcePluginInstaller
      ),
      createSpeechIpc(services.whisperTranscriptionService),
      createDesktopPermissionIpc(assemblePermissions(services.configService)),
      new ChatIpc(services.chatService, services.hookBridge, services.hookTaskDelivery),
      new AgentEngineIpc(services.engineSessionService, (engineId) => {
        const contribution = findAgentEnginePluginContribution(engineId)
        return Boolean(
          contribution &&
          services.appResourcePluginService
            .listCatalog()
            .plugins.some(
              (plugin) => plugin.id === contribution.pluginId && plugin.status === 'available'
            )
        )
      }),
      createVelarHooksIpc(
        services.velarHookRuntime,
        services.velarHookCommandGateway,
        services.velarHookGuideRelay,
        sessionAccess
      ),
      new SkillIpc(
        services.skillFileStore,
        services.skillMarketClient,
        services.modSkillProvider,
        services.bundledSkillProvider
      ),
      new ModelIpc(services.modelService),
      ...createDesktopModMainIpcAdapters({
        contributions: services.modMainContributions,
        services,
        trustPolicy: BundledDesktopModMainTrustPolicy,
      }),
    ],
  })
}
