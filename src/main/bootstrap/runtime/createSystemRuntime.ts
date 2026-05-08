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

/**
 * 创建系统 runtime。
 *
 * 系统层处理的是“工作区外”的桌面能力：进程、端口、日志、shell 环境、
 * 默认编辑器、项目发现和系统级命令。这里仍然依赖 workspaceRootService，
 * 因为很多系统操作需要知道当前 session 的活动项目。
 */
function createSystemRuntime(
  workspaceRuntime: WorkspaceRuntime,
  configStore: ConfigStore
): SystemRuntime {
  // SystemPathHelper 把用户传入路径限制在合理上下文内，避免 Service 到处手写路径逻辑。
  const systemPathHelper = new SystemPathHelper(workspaceRuntime.workspaceRootService)
  const workspaceSearchHelper = new WorkspaceSearchHelper()
  // 集成注册表是可扩展点：内置集成先注册，后续可挂更多系统工具集成。
  const systemIntegrationRegistry = new SystemIntegrationRegistry().register(
    new BuiltInSystemIntegration(systemPathHelper)
  )
  // 系统命令复用 workspace command helper，但路径解析使用 SystemPathHelper。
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

  // DomainService 聚合所有系统能力，Service 层只做更靠近 UI 的转发和组合。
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
