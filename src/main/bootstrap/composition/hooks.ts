import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import type { ScheduledTaskService } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskService'
import type { SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import type { ContextGovernanceSessionRegistry } from '@velaros-ai/agent'
import { isNonBlankString } from '@velaros-ai/core'
import { app } from 'electron'

import { PeerCoordinationService } from '../../chat/PeerCoordination'
import type { ChatService } from '../../chat/Service'
import type { ConfigService } from '../../config/Service'
import { createDesktopHookCommandGateway } from '../../hooks/DesktopHookCommandHandlers'
import { VelarHookGuideRelay } from '../../hooks/VelarHookGuideRelay'
import { VelarHookHttpServer } from '../../hooks/VelarHookHttpServer'
import type { VelarHookRuntime } from '../../hooks/VelarHookRuntime'
import type { DesktopModService } from '../../kernel/ModService'
import type { AppResourcePluginInstaller } from '../../resources/AppResourcePluginInstaller'
import type { AppResourcePluginService } from '../../resources/AppResourcePluginService'
import { VelarHookEndpointStore } from '../../storage/hooks/VelarHookEndpointStore'
import { setPeerCoordinationService } from '../../tools/collections/builtin/Peers.tool'
import { getVelarHookTargetWindow } from '../WindowIdentity'

function normalizeEnvText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function resolveVelarHookToken(): string {
  return normalizeEnvText(process.env['VELAR_HOOKS_TOKEN']) ?? randomUUID()
}

function resolveVelarHookHttpPort(): number {
  const value = Number(process.env['VELAR_HOOKS_PORT'] ?? '48741')
  return Number.isInteger(value) && value >= 0 && value <= 65_535 ? value : 48741
}

/**
 * Hook endpoint 文件路径。
 *
 * 这个文件里除了地址还有 token，**它是凭据文件而不是发现文件**，所以住 userData 而不是
 * `tmpdir()`：Linux 上 tmpdir 是 `/tmp` 这种多用户共享的粘滞位目录，固定文件名在共享目录里
 * 是符号链接攻击的经典靶子；崩溃/强杀后残留的陈旧凭据也会一直躺在那儿。
 * userData 是当前用户私有目录（开发态还会被隔离到 `.velaros/data/electron`），文件本身仍是 0600。
 */
export function resolveVelarHookEndpointFilePath(): string {
  return (
    normalizeEnvText(process.env['VELAR_HOOKS_ENDPOINT_FILE']) ??
    join(app.getPath('userData'), 'velaros-hooks-endpoint.json')
  )
}

/**
 * Velar Hooks 装配：事件总线晚于 chat/scheduler 就绪，此处接线引导中继、命令网关与本机
 * loopback HTTP 服务。op 实现在 `main/hooks/DesktopHook*Handlers`，本文件只做接线。
 */
export function assembleHooks(deps: {
  velarHookRuntime: VelarHookRuntime
  contextGovernanceSessions: ContextGovernanceSessionRegistry
  chatService: ChatService
  scheduledTaskService: Nullable<ScheduledTaskService>
  appResourcePluginService: AppResourcePluginService
  appResourcePluginInstaller: AppResourcePluginInstaller
  configService: ConfigService
  modService: DesktopModService
  /** 控制面 op 内测门控（official/administrator）。 */
  getOfficialPluginAccess: () => boolean
  desktopActions: SystemRuntimeDesktopActions
}) {
  const velarHookGuideRelay = new VelarHookGuideRelay()
  // 同伴面服务在装配根成型，因为它有**两个**消费者：hook 网关（外部引擎成员走 HTTP）
  // 与 `peer:*` 工具（Velar 原生成员走工具）。两边必须是同一个实例，否则"同组"这件事
  // 会因为两份会话目录视图而给出不一致的答案。
  const peerCoordination = new PeerCoordinationService({
    chatService: deps.chatService,
    resolveHookTargetWindow: getVelarHookTargetWindow,
  })
  setPeerCoordinationService(peerCoordination)
  const velarHookCommandGateway = createDesktopHookCommandGateway({
    peerCoordination,
    velarHookRuntime: deps.velarHookRuntime,
    contextGovernanceSessions: deps.contextGovernanceSessions,
    chatService: deps.chatService,
    scheduledTaskService: deps.scheduledTaskService,
    appResourcePluginService: deps.appResourcePluginService,
    appResourcePluginInstaller: deps.appResourcePluginInstaller,
    configService: deps.configService,
    modService: deps.modService,
    guideRelay: velarHookGuideRelay,
    // 控制面 op 家族（导航/配置/引导气泡）内测门控：official/administrator。
    controlPlaneAccess: deps.getOfficialPluginAccess,
    desktopActions: deps.desktopActions,
    resolveHookTargetWindow: getVelarHookTargetWindow,
  })
  const velarHookHttpServer = new VelarHookHttpServer({
    runtime: deps.velarHookRuntime,
    gateway: velarHookCommandGateway,
    host: '127.0.0.1',
    port: resolveVelarHookHttpPort(),
    token: resolveVelarHookToken(),
    resolveSessionId: (rawSessionId) => deps.chatService.resolveHookMemberSessionId(rawSessionId),
    endpointStore: new VelarHookEndpointStore(resolveVelarHookEndpointFilePath()),
  })
  return { velarHookGuideRelay, velarHookCommandGateway, velarHookHttpServer }
}
