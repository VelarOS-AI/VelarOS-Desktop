import { SystemDomainService } from '../../domain/system'
import { BuiltInSystemIntegration } from '../../storage/system/BuiltInSystemIntegration'
import { SystemCommandRunner } from '../../storage/system/SystemCommandRunner'
import { SystemMetricsStore } from '../../storage/system/SystemMetricsStore'
import { SystemPortStore } from '../../storage/system/SystemPortStore'
import { ProjectDiscoveryStore } from '../../storage/system/ProjectDiscoveryStore'
import { SystemProcessStore } from '../../storage/system/SystemProcessStore'
import { SystemPathHelper } from '../../storage/system/SystemPathHelper'
import { SystemIntegrationRegistry } from '../../storage/system/SystemIntegrationRegistry'
import { SystemLogStore } from '../../storage/system/SystemLogStore'
import { SystemSearchStore } from '../../storage/system/SystemSearchStore'
import { SystemDefaultEditorStore } from '../../storage/system/SystemDefaultEditorStore'
import { shellEnvironmentService } from '../../storage/core/ShellEnvironmentService'
import { systemBackgroundTaskStore } from '../../storage/system/SystemBackgroundTaskStore'
import { systemCommandJournalStore } from '../../storage/system/SystemCommandJournalStore'
import { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import { WorkspaceSearchHelper } from '../../storage/workspace/utils/WorkspaceSearchHelper'
import { WorkspaceVerificationHelper } from '../../storage/workspace/utils/WorkspaceVerificationHelper'
import type { ConfigStore } from '../../storage/config/ConfigStore'
import type { SystemRuntime, WorkspaceRuntime } from './MainProcessRuntimeTypes'

function createSystemRuntime(
  workspaceRuntime: WorkspaceRuntime,
  configStore: ConfigStore
): SystemRuntime {
  const systemPathHelper = new SystemPathHelper(workspaceRuntime.workspaceRootService)
  const workspaceSearchHelper = new WorkspaceSearchHelper()
  const systemIntegrationRegistry = new SystemIntegrationRegistry().register(
    new BuiltInSystemIntegration(systemPathHelper)
  )
  const systemCommandRunner = new SystemCommandRunner(
    new WorkspaceCommandHelper(),
    new WorkspaceVerificationHelper(),
    systemPathHelper
  )
  const systemProcessStore = new SystemProcessStore()
  const systemPortStore = new SystemPortStore(systemProcessStore)
  const systemMetricsStore = new SystemMetricsStore(systemProcessStore)
  const projectDiscoveryStore = new ProjectDiscoveryStore()
  const systemLogStore = new SystemLogStore()
  const systemDefaultEditorStore = new SystemDefaultEditorStore(shellEnvironmentService)

  return {
    systemDomainService: new SystemDomainService(
      workspaceRuntime.workspaceRootService,
      workspaceRuntime.workspaceDomainService,
      systemIntegrationRegistry,
      systemCommandRunner,
      systemProcessStore,
      systemPortStore,
      systemMetricsStore,
      projectDiscoveryStore,
      systemLogStore,
      new SystemSearchStore(workspaceSearchHelper),
      configStore,
      shellEnvironmentService,
      systemBackgroundTaskStore,
      systemCommandJournalStore,
      systemDefaultEditorStore
    ),
  }
}

export { createSystemRuntime }
