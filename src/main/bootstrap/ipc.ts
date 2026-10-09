import { createAssistanceIpc } from '../adapters/ipc/AssistanceIpc'
import { createAttachmentIpc } from '../adapters/ipc/AttachmentIpc'
import { createBackgroundTasksIpc } from '../adapters/ipc/BackgroundTasksIpc'
import { createBrowserIpc } from '../adapters/ipc/BrowserIpc'
import { createBrowserPreviewIpc } from '../adapters/ipc/BrowserPreviewIpc'
import { ChatIpc } from '../adapters/ipc/ChatIpc'
import { createCloudAccountIpc } from '../adapters/ipc/CloudAccountIpc'
import { createConfigIpc } from '../adapters/ipc/ConfigIpc'
import { createDesktopPermissionIpc } from '../adapters/ipc/DesktopPermissionIpc'
import { createDesktopUpdateIpc } from '../adapters/ipc/DesktopUpdateIpc'
import { createHistoryIpc } from '../adapters/ipc/HistoryIpc'
import { createIpcRegistry, type IpcRegistryApi } from '../adapters/ipc/IpcRegistry'
import { createMemoryIpc } from '../adapters/ipc/MemoryIpc'
import { ModelIpc } from '../adapters/ipc/ModelIpc'
import { createPluginIpc } from '../adapters/ipc/PluginIpc'
import { createProjectFilesIpc } from '../adapters/ipc/ProjectFilesIpc'
import { createSkillIpc } from '../adapters/ipc/SkillIpc'
import { createStorageIpc } from '../adapters/ipc/StorageIpc'
import { createVelarHooksIpc } from '../adapters/ipc/VelarHooksIpc'
import { createWorkspaceIpc } from '../adapters/ipc/WorkspaceIpc'
import { sessionAccess } from '../application/runtime/SessionAccess'

import { assemblePermissions } from './assembly/RendererIntegration'
import type { ServiceBundle } from './assembly/RuntimeTypes'
import { projectDirectoryStore } from './assembly/SharedResources'

/** 组装业务适配器，并将生命周期交给 IPC 注册器。 */
export function createApplicationIpcRegistry(services: ServiceBundle): IpcRegistryApi {
  return createIpcRegistry({
    adapters: [
      createAssistanceIpc(services.assistanceService),
      createHistoryIpc({
        service: services.historyService,
        state: services.chatStateStore,
        folders: services.chatFolderRegistryStore,
        payloads: services.chatPayloadStore,
        search: services.sessionSearchService,
      }),
      createAttachmentIpc(services.attachmentService),
      createWorkspaceIpc(services.workspaceRootService),
      createBrowserIpc({ browser: services.browserService, roots: services.workspaceRootService }),
      createBrowserPreviewIpc(services.browserPreviewService),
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
      createSkillIpc(services.skills),
      createPluginIpc(services.plugins),
      createDesktopUpdateIpc(services.desktopUpdateService),
      createCloudAccountIpc(services.cloudAccountService),
      createConfigIpc(services.configService),
      createStorageIpc(projectDirectoryStore),
      createDesktopPermissionIpc(assemblePermissions(services.configService, services.plugins)),
      new ChatIpc(services.chatService, services.hookBridge, services.hookTaskDelivery),
      createVelarHooksIpc(services.velarHookGuideRelay, sessionAccess),
      new ModelIpc(services.modelService),
    ],
  })
}
