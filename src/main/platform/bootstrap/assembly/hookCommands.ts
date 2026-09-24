import type { BrowserPreviewServiceApi } from '../../application/services/BrowserPreviewService'
import { tmpdir } from 'node:os'
import type { BrowserWindow } from 'electron'
import type { SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import type { SpaceRuntimeGateProbes } from '@shared/capabilities/DesktopSpaceRuntimeGates'
import type { PeerCoordinationApi } from '../../adapters/hooks/PeerCoordinationService'
import type { SessionExecutionRouterApi } from '../../application/runtime/SessionExecutionRouter'
import type { ChatService } from '../../application/services/ChatService'
import type { DesktopModService } from '../../../kernel/ModService'
import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import { typedIpc } from '../../adapters/ipc'
import type { AppResourcePluginInstallerApi } from '../../infrastructure/resources/AppResourcePluginInstaller'
import type { AppResourcePluginServiceApi } from '../../infrastructure/resources/AppResourcePluginService'
import { HookCaptureStore } from '../../adapters/hooks/HookCaptureStore'
import { HookSessionCommands } from '../../adapters/hooks/HookSessionCommands'
import { HookControlCommands } from '../../adapters/hooks/HookControlCommands'
import { HookGuideCommands } from '../../adapters/hooks/HookGuideCommands'
import { HookWindowCommands } from '../../adapters/hooks/HookWindowCommands'
import { VelarHookCommandGateway, type VelarHookCommandGatewayApi } from '../../adapters/hooks/VelarHookCommandGateway'
import { type HookBridgeApi } from '../../adapters/hooks/HookBridge'
import { type HookCommandPolicy } from '../../domain/types/HooksTypes'
import { type HookTaskDeliveryApi } from '../../adapters/hooks/VelarHookTaskDeliveryRegistry'
import { type VelarHookGuideRelayApi } from '../../adapters/hooks/VelarHookGuideRelay'
import { type VelarHookRuntimeApi } from '../../adapters/hooks/VelarHookRuntime'

interface HookCommandCompositionOptions {
  velarHookRuntime: VelarHookRuntimeApi
  sessionAccess: Pick<SessionAccessApi, 'createLease'>
  commandPolicy: HookCommandPolicy
  browserPreviewService: BrowserPreviewServiceApi
  chatService: ChatService
  sessionInspection: SessionInspectionApi
  runtimeInspection: RuntimeInspectionApi
  appResourcePluginService: AppResourcePluginServiceApi
  appResourcePluginInstaller: AppResourcePluginInstallerApi
  configService: ConfigServiceApi
  modService: DesktopModService
  guideRelay: VelarHookGuideRelayApi
  hookBridge: HookBridgeApi
  hookTaskDelivery: HookTaskDeliveryApi
  /** 控制面 op 内测门控（official/administrator）。 */
  controlPlaneAccess: () => boolean
  desktopActions: SystemRuntimeDesktopActions
  /** hook 目标窗口窄查询（WindowIdentity 标签判定，装配层注入）。 */
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
  /** 同组会话横向协调；装配根建好后同时交给本网关与 `peer:*` 工具，两边共用一个实例。 */
  execution: SessionExecutionRouterApi
  peerCoordination: PeerCoordinationApi
}

/**
 * 桌面 hook 命令网关组装：窗口路由器 + 会话域 + 控制面域两组适配器合成完整命令面。
 * 所有外部指令回旋到正式 chat/kernel 入口；本文件只做拼装，不含任何 op 实现。
 */
export function assembleHookCommands(
  deps: HookCommandCompositionOptions
): VelarHookCommandGatewayApi {
  const windowCommands = new HookWindowCommands({
    resolveWindow: deps.resolveHookTargetWindow,
    bridge: deps.hookBridge,
    renderer: typedIpc.renderer,
    captures: new HookCaptureStore(tmpdir()),
    focusPage: deps.desktopActions.focusMainWindowAtPagePath,
    controlPlaneAccess: deps.controlPlaneAccess,
  })

  const guideCommands = new HookGuideCommands({
    relay: deps.guideRelay,
    bridge: deps.hookBridge,
    renderer: typedIpc.renderer,
    resolveWindow: deps.resolveHookTargetWindow,
    controlPlaneAccess: deps.controlPlaneAccess,
  })
  const controlCommands = new HookControlCommands({
    config: deps.configService,
    resources: deps.appResourcePluginService,
    installer: deps.appResourcePluginInstaller,
    mods: deps.modService,
    renderer: typedIpc.renderer,
    controlPlaneAccess: deps.controlPlaneAccess,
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

  const sessionCommands = new HookSessionCommands({
    runtime: deps.velarHookRuntime,
    sessions: deps.sessionInspection,
    inspection: deps.runtimeInspection,
    execution: deps.execution,
    windows: windowCommands,
    guides: guideCommands,
    delivery: deps.hookTaskDelivery,
    peers: deps.peerCoordination,
    spaceRuntimeGateProbes,
    resolveWindow: deps.resolveHookTargetWindow,
    abort: (window, input, authorization) =>
      deps.chatService.handleAbortAndReport(window, input, authorization),
    browserPreview: deps.desktopActions.showBrowserPreviewWindow
      ? {
          show: deps.desktopActions.showBrowserPreviewWindow,
          describe: () => deps.browserPreviewService.describe(),
        }
      : undefined,
  })

  return new VelarHookCommandGateway({
    runtime: deps.velarHookRuntime,
    sessionAccess: deps.sessionAccess,
    policy: deps.commandPolicy,
    adapters: {
      focusSession: windowCommands.focusSession,
      captureWindow: windowCommands.captureWindow,
      bridgePing: windowCommands.bridgePing,
      navigatePage: windowCommands.navigatePage,
      guideOp: guideCommands.guideOp,
      configOp: controlCommands.configOp,
      modOp: controlCommands.modOp,
      pluginOp: controlCommands.pluginOp,
      resolveSendTargetSpaceAvailability: sessionCommands.resolveSendTargetSpaceAvailability,
      sendTask: sessionCommands.sendTask,
      abortSession: sessionCommands.abortSession,
      provideGuidance: sessionCommands.provideGuidance,
      provideInput: sessionCommands.provideInput,
      showBrowserPreview: sessionCommands.showBrowserPreview,
      getStatus: sessionCommands.getStatus,
      getTranscript: sessionCommands.getTranscript,
      getDebug: sessionCommands.getDebug,
      resolveConfirmation: sessionCommands.resolveConfirmation,
      getRuntimeStatus: sessionCommands.getRuntimeStatus,
      waitForIdle: sessionCommands.waitForIdle,
      listSessions: sessionCommands.listSessions,
      listPeers: sessionCommands.listPeers,
      sendPeerMessage: sessionCommands.sendPeerMessage,
      spawnMember: sessionCommands.spawnMember,
      resolveSessionId: (rawSessionId) =>
        deps.sessionInspection.resolveHookMemberSessionId(rawSessionId),
    },
  })
}
