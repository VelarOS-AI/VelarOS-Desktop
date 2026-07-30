import type { ContextGovernanceSessionRegistry } from '@velaros-ai/agent'
import type { BrowserWindow } from 'electron'

import type { ChatService } from '../chat/Service'
import type { ConfigService } from '../config/Service'
import type { DesktopModService } from '../kernel/ModService'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'
import type { ScheduledTaskService } from '../scheduler/ScheduledTaskService'
import type { SystemRuntimeDesktopActions } from '../system/Runtime'

import { createDesktopHookControlPlaneAdapters } from './DesktopHookControlPlaneHandlers'
import { createDesktopHookSessionAdapters } from './DesktopHookSessionHandlers'
import { DesktopHookWindowRouter } from './DesktopHookWindowRouting'
import { VelarHookCommandGateway } from './VelarHookCommandGateway'
import type { VelarHookGuideRelay } from './VelarHookGuideRelay'
import type { VelarHookRuntime } from './VelarHookRuntime'

interface DesktopHookCommandGatewayDependencies {
  velarHookRuntime: VelarHookRuntime
  contextGovernanceSessions: ContextGovernanceSessionRegistry
  chatService: ChatService
  scheduledTaskService: ScheduledTaskService
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  modService: DesktopModService
  guideRelay: VelarHookGuideRelay
  /** 控制面 op 内测门控（official/administrator）。 */
  controlPlaneAccess: () => boolean
  desktopActions: SystemRuntimeDesktopActions
  /** hook 目标窗口窄查询（WindowIdentity 标签判定，装配层注入）。 */
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
}

/**
 * 桌面 hook 命令网关组装：窗口路由器 + 会话域 + 控制面域两组适配器合成完整命令面。
 * 所有外部指令回旋到正式 chat/kernel 入口；本文件只做拼装，不含任何 op 实现。
 */
function createDesktopHookCommandGateway(
  deps: DesktopHookCommandGatewayDependencies
): VelarHookCommandGateway {
  const windowRouter = new DesktopHookWindowRouter({
    resolveHookSessionSurface: (sessionId) => deps.chatService.resolveHookSessionSurface(sessionId),
    resolveHookTargetWindow: deps.resolveHookTargetWindow,
  })

  return new VelarHookCommandGateway(deps.velarHookRuntime, {
    ...createDesktopHookSessionAdapters({
      velarHookRuntime: deps.velarHookRuntime,
      contextGovernanceSessions: deps.contextGovernanceSessions,
      chatService: deps.chatService,
      scheduledTaskService: deps.scheduledTaskService,
      windowRouter,
      desktopActions: deps.desktopActions,
      resolveHookTargetWindow: deps.resolveHookTargetWindow,
    }),
    ...createDesktopHookControlPlaneAdapters({
      appResourcePluginService: deps.appResourcePluginService,
      appResourcePluginInstaller: deps.appResourcePluginInstaller,
      configService: deps.configService,
      modService: deps.modService,
      contextGovernanceSessions: deps.contextGovernanceSessions,
      guideRelay: deps.guideRelay,
      controlPlaneAccess: deps.controlPlaneAccess,
      desktopActions: deps.desktopActions,
      resolveHookTargetWindow: deps.resolveHookTargetWindow,
    }),
    resolveSessionId: (rawSessionId) => deps.chatService.resolveHookMemberSessionId(rawSessionId),
  })
}

export { createDesktopHookCommandGateway }
export type { DesktopHookCommandGatewayDependencies }
