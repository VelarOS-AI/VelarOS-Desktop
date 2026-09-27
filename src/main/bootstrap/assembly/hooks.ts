import type { HookBridgeApi } from '@main/adapters/hooks/HookBridge'
import type { VelarHookGuideRelayApi } from '@main/adapters/hooks/VelarHookGuideRelay'
import type { VelarHookRuntimeApi } from '@main/adapters/hooks/VelarHookRuntime'
import type { HookTaskDeliveryApi } from '@main/adapters/hooks/VelarHookTaskDeliveryRegistry'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

import { PeerCoordinationService } from '../../adapters/hooks/PeerCoordinationService'
import { typedIpc } from '../../adapters/ipc'
import { getVelarHookTargetWindow } from '../../adapters/windows/WindowIdentity'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import type { BrowserPreviewServiceApi } from '../../application/services/BrowserPreviewService'
import type { ChatService } from '../../application/services/ChatService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { RuntimeInspectionApi } from '../../application/services/RuntimeInspectionService'
import type { SessionInspectionApi } from '../../application/services/SessionInspectionService'
import type { SessionExecutionResolver } from '../../domain/types/ConversationTypes'

import { assembleHookCommands } from './hookCommands'
import { assembleHookTransport } from './HooksAssembly'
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
  configService: ConfigServiceApi
  /** 控制面 op 内测门控（official/administrator）。 */
  hasOfficialMemberAccess: () => boolean
  desktopActions: DesktopActions
  browserPreview: Pick<BrowserPreviewServiceApi, 'describe'>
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
    configService: deps.configService,
    guideRelay: velarHookGuideRelay,
    // 控制面 op 家族（导航/配置/引导气泡）内测门控：official/administrator。
    controlPlaneAccess: deps.hasOfficialMemberAccess,
    desktopActions: deps.desktopActions,
    browserPreview: deps.browserPreview,
    resolveHookTargetWindow: getVelarHookTargetWindow,
  })
  const velarHookHttpServer = assembleHookTransport({
    runtime: deps.velarHookRuntime,
    executeCommand: (command) => velarHookCommandGateway.execute(command),
    resolveSessionId: (sessionId) => deps.sessionInspection.resolveHookMemberSessionId(sessionId),
  })
  return { velarHookCommandGateway, velarHookHttpServer }
}
