import type { BrowserWindow } from 'electron'

import type {
  AppCrewBrowserPreviewWindowRequest,
  AppOpenPetWindowRequest,
  PetChatReplyEvent,
} from '@velaros/ipc'

import type { SystemRuntime, WorkspaceRuntime } from '../bootstrap/RuntimeTypes'
import type { ConfigStore } from '../config/Store'
import { shellEnvService } from '../storage/core/ShellEnv'
import { CommandHelper } from '../workspace/storage/commands/Helpers'
import { CommandVerification } from '../workspace/storage/commands/Verification'

import type { DesktopPointerDriver } from './domain/DesktopPointer'
import { SystemDomainService } from './domain/Service'
import { systemBackgroundTaskStore } from './storage/commands/BackgroundTasks'
import { systemCommandJournalStore } from './storage/commands/Journal'
import { SystemCommands } from './storage/commands/Runner'
import { BuiltInIntegration } from './storage/integrations/BuiltIn'
import { DefaultEditorStore } from './storage/integrations/DefaultEditor'
import { IntegrationRegistry } from './storage/integrations/Registry'
import { LogStore } from './storage/Logs'
import { SystemPaths } from './storage/Path'
import { ProcessMetrics } from './storage/process/Metrics'
import { PortStore } from './storage/process/Ports'
import { ProcessStore } from './storage/process/Processes'
import { ProjectDiscovery } from './storage/Projects'
import { SystemSearchStore } from './storage/SearchStore'

interface SystemRuntimeDesktopActions {
  openLightPath?: (path: string) => Promise<void>
  /** hook 控制面 navigate_page：把主窗口导航到指定 hash 路由并聚焦。 */
  focusMainWindowAtPagePath?: (pagePath: string) => Promise<void>
  /** hook 控制面 pet_op：召唤/收回桌面宠物窗。 */
  openPetWindow?: (request?: AppOpenPetWindowRequest) => Promise<void>
  closePetWindow?: () => void
  isPetWindowEnabled?: () => boolean
  /** 桌宠管家：把管家回复推送到宠物窗（窗口已关则静默丢弃）。 */
  sendPetChatReply?: (event: PetChatReplyEvent) => void
  desktopPointerDriver?: DesktopPointerDriver
  /** 按项目根匹配已开的 standalone Workbench 窗口（hook 任务窗口先行用）。 */
  findWorkbenchWindowByRootPath?: (projectRootPath: string) => Nullable<BrowserWindow>
  /** 打开（或复用聚焦）项目根对应的 Workbench 窗口，并把项目注册进项目工作区。 */
  openWorkbenchWindowForRoot?: (input: {
    projectRootPath: string
    projectName?: LooseOptional<string>
  }) => Promise<BrowserWindow>
  /** 显示独立的系统级 browser crew 画中画观察窗；hooks 与侧边栏共用主进程窗口实现。 */
  showCrewBrowserPreviewWindow?: (input: {
    target: AppCrewBrowserPreviewWindowRequest
    ownerWindow?: LooseOptional<BrowserWindow>
  }) => Promise<{
    windowId: number
    visible: boolean
    alwaysOnTop: boolean
    movable: boolean
    resizable: boolean
    bounds: Electron.Rectangle
  }>
}

/**
 * 创建系统 runtime。
 *
 * 系统层处理的是“工作区外”的桌面能力：进程、端口、日志、shell 环境、
 * 默认编辑器、项目发现和系统级命令。这里仍然依赖 workspaceRootService，
 * 因为很多系统操作需要知道当前 session 的活动项目。
 */
function createSystemRuntime(
  workspaceRuntime: WorkspaceRuntime,
  configStore: ConfigStore,
  desktopActions: SystemRuntimeDesktopActions = {}
): SystemRuntime {
  // SystemPaths 把用户传入路径限制在合理上下文内，避免 Service 到处手写路径逻辑。
  const systemPaths = new SystemPaths(workspaceRuntime.workspaceRootService)
  // 集成注册表是可扩展点：内置集成先注册，后续可挂更多系统工具集成。
  const integrations = new IntegrationRegistry().register(
    new BuiltInIntegration(systemPaths, {
      openLightPath: desktopActions.openLightPath,
    })
  )
  // 系统命令复用 workspace command helper，但路径解析使用 SystemPaths。
  const systemCommands = new SystemCommands(
    new CommandHelper(),
    new CommandVerification(),
    systemPaths
  )
  const processes = new ProcessStore()
  const ports = new PortStore(processes)
  const metrics = new ProcessMetrics(processes)
  const projects = new ProjectDiscovery()
  const logs = new LogStore()
  const defaultEditor = new DefaultEditorStore(shellEnvService)

  // DomainService 聚合所有系统能力，Service 层只做更靠近 UI 的转发和组合。
  return {
    systemDomainService: new SystemDomainService(
      workspaceRuntime.workspaceRootService,
      workspaceRuntime.workspaceDomainService,
      integrations,
      systemCommands,
      processes,
      ports,
      metrics,
      projects,
      logs,
      new SystemSearchStore(),
      configStore,
      shellEnvService,
      systemBackgroundTaskStore,
      systemCommandJournalStore,
      defaultEditor,
      desktopActions.desktopPointerDriver
    ),
  }
}

export { createSystemRuntime }
export type { SystemRuntimeDesktopActions }
