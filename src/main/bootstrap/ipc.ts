import { createAssistanceIpc } from '../adapters/ipc/AssistanceIpc'
import { createAttachmentIpc } from '../adapters/ipc/AttachmentIpc'
import { createBackgroundTasksIpc } from '../adapters/ipc/BackgroundTasksIpc'
import { createBrowserIpc } from '../adapters/ipc/BrowserIpc'
import { ChatIpc } from '../adapters/ipc/ChatIpc'
import { createCloudAccountIpc } from '../adapters/ipc/CloudAccountIpc'
import { createConfigIpc } from '../adapters/ipc/ConfigIpc'
import { createDesktopPermissionIpc } from '../adapters/ipc/DesktopPermissionIpc'
import { createDesktopUpdateIpc } from '../adapters/ipc/DesktopUpdateIpc'
import { FeatureActionIpc } from '../adapters/ipc/FeatureActionIpc'
import { createFeatureIpc } from '../adapters/ipc/FeatureIpc'
import { createHistoryIpc } from '../adapters/ipc/HistoryIpc'
import { createIpcRegistry, type IpcRegistryApi } from '../adapters/ipc/IpcRegistry'
import { createMemoryIpc } from '../adapters/ipc/MemoryIpc'
import { ModelIpc } from '../adapters/ipc/ModelIpc'
import { createPeopleIpc } from '../adapters/ipc/PeopleIpc'
import { createProjectFilesIpc } from '../adapters/ipc/ProjectFilesIpc'
import { createPublicApiIpc } from '../adapters/ipc/PublicApiIpc'
import { createScheduledTasksIpc } from '../adapters/ipc/ScheduledTasksIpc'
import { createVelarHooksIpc } from '../adapters/ipc/VelarHooksIpc'
import { createWorkspaceIpc } from '../adapters/ipc/WorkspaceIpc'
import { FeatureActionSandbox } from '../adapters/windows/FeatureActionSandbox'
import { FeatureActionService } from '../application/services/FeatureActionService'
import { sessionAccess } from '../application/runtime/SessionAccess'
import { createRunChangesPatchStore } from '../infrastructure/storage/RunChangesPatchStore'

import { getSettingsFilePath } from './assembly/Services'
import { storagePathService } from './assembly/SharedResources'

import { assemblePermissions } from './assembly/RendererIntegration'
import type { ServiceBundle } from './assembly/RuntimeTypes'

/** 组装业务适配器，并将生命周期交给 IPC 注册器。 */
export function createApplicationIpcRegistry(services: ServiceBundle): IpcRegistryApi {
  return createIpcRegistry({
    adapters: [
      createAssistanceIpc(services.assistanceService),
      createHistoryIpc({
        service: services.historyService,
        state: services.chatStateStore,
        folders: services.chatFolderRegistryStore,
        search: services.sessionSearchService,
        patches: createRunChangesPatchStore(storagePathService.getConversationRuntimeDir()),
        paths: storagePathService,
      }),
      createAttachmentIpc(services.attachmentService),
      createWorkspaceIpc(services.workspaceRootService),
      createBrowserIpc(services.browserService),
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
      createScheduledTasksIpc(services.scheduledTasks, services.features),
      createMemoryIpc(services.memoryService, services.features),
      createPeopleIpc(services.people, services.features),
      createFeatureIpc(services.features),
      new FeatureActionIpc(
        new FeatureActionService(
          services.features,
          new FeatureActionSandbox(),
          (sessionId) => !!services.workspaceRootService.getKnownActiveProjectRootPath(sessionId)
        )
      ),
      createPublicApiIpc({ server: services.publicApi, grants: services.publicApiGrants }),
      createDesktopUpdateIpc(services.desktopUpdateService),
      createCloudAccountIpc(services.cloudAccountService),
      createConfigIpc(services.configService, services.webSearchSettings, getSettingsFilePath()),
      createDesktopPermissionIpc(assemblePermissions(services.configService, services.features)),
      new ChatIpc(services.chatService, services.hookBridge, services.hookTaskDelivery),
      createVelarHooksIpc(services.velarHookGuideRelay, sessionAccess),
      new ModelIpc(services.modelService),
    ],
  })
}
