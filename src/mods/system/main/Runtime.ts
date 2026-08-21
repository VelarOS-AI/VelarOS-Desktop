import { systemBackgroundTaskStore } from '@main/host/commands/BackgroundTasks'
import { CommandHelper } from '@main/host/commands/CommandHelper'
import { CommandVerification } from '@main/host/commands/CommandVerification'
import { systemCommandJournalStore } from '@main/host/commands/Journal'
import type { BrowserWindow } from 'electron'

import type { AppBrowserPreviewWindowRequest } from '@velaros/ipc'

import type { SystemRuntime, WorkspaceRuntime } from '../../../main/bootstrap/RuntimeTypes'
import type { ConfigStore } from '../../../main/config/Store'
import { shellEnvService } from '../../../main/storage/core/ShellEnv'

import type { DesktopPointerDriver } from './domain/DesktopPointer'
import { SystemDomainService } from './domain/Service'
import { SystemCommands } from './storage/commands/Runner'
import { BuiltInIntegration } from './storage/integrations/BuiltIn'
import { DefaultEditorStore } from './storage/integrations/DefaultEditor'
import { IntegrationRegistry } from './storage/integrations/Registry'
import { SystemPaths } from './storage/Path'
import { ProcessMetrics } from './storage/process/Metrics'
import { PortStore } from './storage/process/Ports'
import { ProcessStore } from './storage/process/Processes'
import { SystemSearchStore } from './storage/SearchStore'

interface SystemRuntimeDesktopActions {
  openLightPath?: (path: string) => Promise<void>
  /** hook 控制面 navigate_page：把主窗口导航到指定 hash 路由并聚焦。 */
  focusMainWindowAtPagePath?: (pagePath: string) => Promise<void>
  desktopPointerDriver?: DesktopPointerDriver
  /** 显示独立的系统级浏览器画中画观察窗；当前唯一入口是 hooks 的 showBrowserPreview 命令。 */
  showBrowserPreviewWindow?: (input: {
    target: AppBrowserPreviewWindowRequest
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
 * 默认编辑器和系统级命令。这里仍然依赖 workspaceRootService，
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
  const integrations = new IntegrationRegistry().register(new BuiltInIntegration(systemPaths))
  // 系统命令复用 workspace command helper，但路径解析使用 SystemPaths。
  const systemCommands = new SystemCommands(
    new CommandHelper(),
    new CommandVerification(),
    systemPaths
  )
  const processes = new ProcessStore()
  const ports = new PortStore(processes)
  const metrics = new ProcessMetrics(processes)
  const defaultEditor = new DefaultEditorStore(shellEnvService)

  // DomainService 聚合所有系统能力，Service 层只做更靠近 UI 的转发和组合。
  return {
    systemDomainService: new SystemDomainService(
      workspaceRuntime.workspaceRootService,
      integrations,
      systemCommands,
      processes,
      ports,
      metrics,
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
