import { net } from 'electron'

import { createAssistanceIpc } from '../adapters/ipc/AssistanceIpc'
import { createAttachmentIpc } from '../adapters/ipc/AttachmentIpc'
import { createBackgroundTasksIpc } from '../adapters/ipc/BackgroundTasksIpc'
import { createBrowserIpc } from '../adapters/ipc/BrowserIpc'
import { ChatIpc } from '../adapters/ipc/ChatIpc'
import { createCloudAccountIpc } from '../adapters/ipc/CloudAccountIpc'
import { createConfigIpc } from '../adapters/ipc/ConfigIpc'
import { createDesktopPermissionIpc } from '../adapters/ipc/DesktopPermissionIpc'
import { createDesktopUpdateIpc } from '../adapters/ipc/DesktopUpdateIpc'
import { createFeatureIpc } from '../adapters/ipc/FeatureIpc'
import { createHistoryIpc } from '../adapters/ipc/HistoryIpc'
import { createIpcRegistry, type IpcRegistryApi } from '../adapters/ipc/IpcRegistry'
import { createMemoryIpc } from '../adapters/ipc/MemoryIpc'
import { ModelIpc } from '../adapters/ipc/ModelIpc'
import { createPeopleIpc } from '../adapters/ipc/PeopleIpc'
import { createProjectFilesIpc } from '../adapters/ipc/ProjectFilesIpc'
import { createVelarHooksIpc } from '../adapters/ipc/VelarHooksIpc'
import { createWorkspaceIpc } from '../adapters/ipc/WorkspaceIpc'
import { sessionAccess } from '../application/runtime/SessionAccess'
import { TavilySettingsService } from '../application/services/TavilySettingsService'

import { assemblePermissions } from './assembly/RendererIntegration'
import type { ServiceBundle } from './assembly/RuntimeTypes'
import { tavilyCredentials } from './assembly/SharedResources'

/** 组装业务适配器，并将生命周期交给 IPC 注册器。 */
export function createApplicationIpcRegistry(services: ServiceBundle): IpcRegistryApi {
  const tavilySettings = new TavilySettingsService(tavilyCredentials, (url, init) =>
    net.fetch(url.toString(), init)
  )
  return createIpcRegistry({
    adapters: [
      createAssistanceIpc(services.assistanceService),
      createHistoryIpc({
        service: services.historyService,
        state: services.chatStateStore,
        folders: services.chatFolderRegistryStore,
        search: services.sessionSearchService,
      }),
      createAttachmentIpc(services.attachmentService),
      createWorkspaceIpc(services.workspaceRootService),
      createBrowserIpc({ browser: services.browserService }),
      createProjectFilesIpc({
        files: services.projectFileBrowser,
        git: services.projectGitStatusReader,
        roots: services.workspaceRootService,
        conversations: services.conversationRuntime,
      }),
      createBackgroundTasksIpc({
        shells: services.shellHosts,
        roots: services.workspaceRootService,
      }),
      createMemoryIpc(services.memoryService),
      createPeopleIpc(services.people),
      createFeatureIpc(services.features),
      createDesktopUpdateIpc(services.desktopUpdateService),
      createCloudAccountIpc(services.cloudAccountService),
      createConfigIpc(services.configService, tavilySettings),
      createDesktopPermissionIpc(assemblePermissions(services.configService, services.features)),
      new ChatIpc(services.chatService, services.hookBridge, services.hookTaskDelivery),
      createVelarHooksIpc(services.velarHookGuideRelay, sessionAccess),
      new ModelIpc(services.modelService),
    ],
  })
}
