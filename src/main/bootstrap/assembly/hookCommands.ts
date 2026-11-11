import { tmpdir } from 'node:os'

import type { BrowserWindow } from 'electron'

import { type HookBridgeApi } from '../../adapters/hooks/HookBridge'
import { HookCaptureStore } from '../../adapters/hooks/HookCaptureStore'
import { HookControlCommands } from '../../adapters/hooks/HookControlCommands'
import { HookGuideCommands } from '../../adapters/hooks/HookGuideCommands'
import { HookSessionCommands } from '../../adapters/hooks/HookSessionCommands'
import { HookWindowCommands } from '../../adapters/hooks/HookWindowCommands'
import type { PeerCoordinationApi } from '../../adapters/hooks/PeerCoordinationService'
import {
  VelarHookCommandGateway,
  type VelarHookCommandGatewayApi,
} from '../../adapters/hooks/VelarHookCommandGateway'
import { type VelarHookGuideRelayApi } from '../../adapters/hooks/VelarHookGuideRelay'
import { type VelarHookRuntimeApi } from '../../adapters/hooks/VelarHookRuntime'
import { type HookTaskDeliveryApi } from '../../adapters/hooks/VelarHookTaskDeliveryRegistry'
import { typedIpc } from '../../adapters/ipc/IpcTransport'
import type { SessionAccessApi } from '../../application/runtime/SessionAccess'
import type { BrowserServiceApi } from '../../application/services/BrowserService'
import type { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { SessionExecutionResolver } from '../../domain/types/ConversationTypes'

import type { DesktopActions } from './RuntimeTypes'

interface HookCommandCompositionOptions {
  velarHookRuntime: VelarHookRuntimeApi
  sessionAccess: Pick<SessionAccessApi, 'createLease'>
  chatService: ChatService
  sessionInspection: SessionInspectionApi
  runtimeInspection: RuntimeInspectionApi
  configService: ConfigServiceApi
  guideRelay: VelarHookGuideRelayApi
  hookBridge: HookBridgeApi
  hookTaskDelivery: HookTaskDeliveryApi
  /** 控制面 op 内测门控（official/administrator）。 */
  controlPlaneAccess: () => boolean
  desktopActions: DesktopActions
  browserService: Pick<BrowserServiceApi, 'showSessionWindow'>
  /** hook 目标窗口窄查询（WindowIdentity 标签判定，装配层注入）。 */
  resolveHookTargetWindow: () => Nullable<BrowserWindow>
  /** 同组会话横向协调；装配根建好后同时交给本网关与 `peer:*` 工具，两边共用一个实例。 */
  execution: SessionExecutionResolver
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
    renderer: typedIpc.renderer,
    controlPlaneAccess: deps.controlPlaneAccess,
  })

  const sessionCommands = new HookSessionCommands({
    runtime: deps.velarHookRuntime,
    sessions: deps.sessionInspection,
    inspection: deps.runtimeInspection,
    execution: deps.execution,
    windows: windowCommands,
    delivery: deps.hookTaskDelivery,
    peers: deps.peerCoordination,
    resolveWindow: deps.resolveHookTargetWindow,
    abort: (window, input, authorization) =>
      deps.chatService.handleAbortAndReport(window, input, authorization),
    showBrowserWindow: (sessionId) => deps.browserService.showSessionWindow(sessionId),
  })

  return new VelarHookCommandGateway({
    runtime: deps.velarHookRuntime,
    sessionAccess: deps.sessionAccess,
    adapters: {
      focusSession: windowCommands.focusSession,
      captureWindow: windowCommands.captureWindow,
      bridgePing: windowCommands.bridgePing,
      navigatePage: windowCommands.navigatePage,
      guideOp: guideCommands.guideOp,
      configOp: controlCommands.configOp,
      sendTask: sessionCommands.sendTask,
      abortSession: sessionCommands.abortSession,
      provideGuidance: sessionCommands.provideGuidance,
      provideInput: sessionCommands.provideInput,
      showBrowserWindow: sessionCommands.showBrowserWindow,
      getStatus: sessionCommands.getStatus,
      getTranscript: sessionCommands.getTranscript,
      getDebug: sessionCommands.getDebug,
      resolveConfirmation: sessionCommands.resolveConfirmation,
      getRuntimeStatus: sessionCommands.getRuntimeStatus,
      waitForIdle: sessionCommands.waitForIdle,
      listSessions: sessionCommands.listSessions,
      listPeers: sessionCommands.listPeers,
      sendPeerMessage: sessionCommands.sendPeerMessage,
      resolveSessionId: (rawSessionId) =>
        deps.sessionInspection.resolveHookMemberSessionId(rawSessionId),
    },
  })
}
