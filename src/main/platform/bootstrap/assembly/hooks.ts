import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { assembleHookTransport } from './HooksAssembly'
import { assembleHookCommands } from './hookCommands'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'

import { PeerCoordinationService } from '../../adapters/hooks/PeerCoordinationService'
import { typedIpc } from '../../adapters/ipc'
import type { SessionExecutionResolver } from '../../domain/types/ConversationTypes'
import type { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { HookBridgeApi } from '@main/platform/adapters/hooks/HookBridge'
import type { HookTaskDeliveryApi } from '@main/platform/adapters/hooks/VelarHookTaskDeliveryRegistry'
import type { VelarHookGuideRelayApi } from '@main/platform/adapters/hooks/VelarHookGuideRelay'
import type { VelarHookRuntimeApi } from '@main/platform/adapters/hooks/VelarHookRuntime'
import type { AppResourcePluginInstallerApi } from '../../infrastructure/resources/AppResourcePluginInstaller'
import type { AppResourcePluginServiceApi } from '../../infrastructure/resources/AppResourcePluginService'
import { getVelarHookTargetWindow } from '../../adapters/windows/WindowIdentity'
import type { DesktopActions } from './RuntimeTypes'

/**
 * Velar Hooks 装配：事件总线晚于 chat/scheduler 就绪，此处接线引导中继、命令网关与本机
 * loopback HTTP 服务。命令实现由 `platform/hooks` 持有，本文件连接现有业务服务与应用入口。
 */
export function assembleHooks(deps: {
  execution: SessionExecutionResolver
  velarHookRuntime: VelarHookRuntimeApi
  hookBridge: HookBridgeApi
  hookTaskDelivery: HookTaskDeliveryApi
  velarHookGuideRelay: VelarHookGuideRelayApi
  chatService: ChatService
  sessionInspection: SessionInspectionApi
  runtimeInspection: RuntimeInspectionApi
  appResourcePluginService: AppResourcePluginServiceApi
  appResourcePluginInstaller: AppResourcePluginInstallerApi
  configService: ConfigServiceApi
  /** 控制面 op 内测门控（official/administrator）。 */
  getOfficialPluginAccess: () => boolean
  desktopActions: DesktopActions
}) {
  const { hookBridge, hookTaskDelivery, velarHookGuideRelay } = deps
  // 同伴面服务在装配根成型，外部 AI 客户端经 hook 网关的 HTTP 使用它。
  const peerCoordination = new PeerCoordinationService({
    sessions: deps.sessionInspection,
    resolveWindow: getVelarHookTargetWindow,
    bridge: deps.hookBridge,
    renderer: typedIpc.renderer,
  })
  const velarHookCommandGateway = assembleHookCommands({
    execution: deps.execution,
    sessionAccess,
    commandPolicy: {
      spaces: spaceRegistry.list().map((space) => ({ id: space.id, binding: space.binding })),
    },
    peerCoordination,
    hookBridge,
    hookTaskDelivery,
    velarHookRuntime: deps.velarHookRuntime,
    chatService: deps.chatService,
    sessionInspection: deps.sessionInspection,
    runtimeInspection: deps.runtimeInspection,
    appResourcePluginService: deps.appResourcePluginService,
    appResourcePluginInstaller: deps.appResourcePluginInstaller,
    configService: deps.configService,
    guideRelay: velarHookGuideRelay,
    // 控制面 op 家族（导航/配置/引导气泡）内测门控：official/administrator。
    controlPlaneAccess: deps.getOfficialPluginAccess,
    desktopActions: deps.desktopActions,
    resolveHookTargetWindow: getVelarHookTargetWindow,
  })
  const velarHookHttpServer = assembleHookTransport({
    runtime: deps.velarHookRuntime,
    executeCommand: (command) => velarHookCommandGateway.execute(command),
    resolveSessionId: (sessionId) => deps.sessionInspection.resolveHookMemberSessionId(sessionId),
  })
  return { velarHookCommandGateway, velarHookHttpServer }
}
