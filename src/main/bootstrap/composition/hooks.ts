import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ScheduledTaskService } from '@mods/scheduled-tasks/main/runtime/ScheduledTaskService'
import type { SystemRuntimeDesktopActions } from '@mods/system/main/Runtime'
import type { ContextGovernanceSessionRegistry } from '@velaros-ai/agent'
import { isNonBlankString } from '@velaros-ai/core'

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

export function resolveVelarHookEndpointFilePath(): string {
  return (
    normalizeEnvText(process.env['VELAR_HOOKS_ENDPOINT_FILE']) ??
    join(tmpdir(), 'velaros-hooks-endpoint.json')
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
  const velarHookCommandGateway = createDesktopHookCommandGateway({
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
