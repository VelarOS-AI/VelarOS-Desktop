import type { ScheduledTaskService } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskService'
import type { SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import type { ContextGovernanceSessionRegistry } from '@velaros-ai/agent'
import type { BrowserWindow } from 'electron'

import type { SpaceRuntimeGateProbes } from '@shared/capabilities/DesktopSpaceRuntimeGates'

import type { PeerCoordinationService } from '../chat/PeerCoordination'
import type { ChatService } from '../chat/Service'
import type { ConfigService } from '../config/Service'
import type { DesktopModService } from '../kernel/ModService'
import type { AppResourcePluginInstaller } from '../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../resources/AppResourcePluginService'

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
  scheduledTaskService: Nullable<ScheduledTaskService>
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
  /** 同组会话横向协调；装配根建好后同时交给本网关与 `peer:*` 工具，两边共用一个实例。 */
  peerCoordination: PeerCoordinationService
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

  /**
   * 空间运行期门的真值源。
   *
   * 两条都刻意用**闭包每次现问**而不是装配期取值：mod 启停（`mod enable`）与配置开关
   * （`config patch`）都能在进程活着时改变，取一次快照的门会一直守着启动那一刻的世界。
   * 而 headless 驱动最常见的自愈动作恰恰就是"开了门再试一次"。
   */
  const spaceRuntimeGateProbes: SpaceRuntimeGateProbes = {
    isAgentModActive: (modId) => deps.modService.isModActive(modId),
    isAdvancedRuntimeFlagEnabled: (flag) => deps.configService.systemConfig.advancedRuntime[flag],
  }

  return new VelarHookCommandGateway(deps.velarHookRuntime, {
    ...createDesktopHookSessionAdapters({
      velarHookRuntime: deps.velarHookRuntime,
      contextGovernanceSessions: deps.contextGovernanceSessions,
      chatService: deps.chatService,
      scheduledTaskService: deps.scheduledTaskService,
      windowRouter,
      desktopActions: deps.desktopActions,
      resolveHookTargetWindow: deps.resolveHookTargetWindow,
      spaceRuntimeGateProbes,
      peerCoordination: deps.peerCoordination,
      guideRelay: deps.guideRelay,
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
