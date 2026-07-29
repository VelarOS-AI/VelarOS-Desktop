import { mountMemoryAdapter } from '@velaros-ai/memory/adapter-kernel'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { resolveTurnContextSourceScopes } from '@shared/capabilities/DesktopTurnContextPolicy'

import type { ConfigService } from '../../config/Service'
import { resolveDesktopMemoryHostScope } from '../../memory/DesktopMemoryScope'
import { createDesktopMemoryHostIdleSignal } from '../../memory/HostIdleSignal'
import type { MemoryRuntime, WorkspaceRuntime } from '../RuntimeTypes'

/** `mountMemoryAdapter` 的装配结果（capture 桥 / turn-context 源 / Dream 门面 / 记忆库服务）。 */
export type DesktopMemoryAdapter = ReturnType<typeof mountMemoryAdapter>

/**
 * 记忆适配器唯一组装入口：三端口（capture 桥 / turn-context 源 memory.recall / Dream 调度门面）
 * 在此一处接线。kernel 对 @velaros-ai/memory 零 import——宿主只把领域服务 + 宿主空闲信号 + 配置/
 * 工作区读数端口递进适配器，散在三处的策略服务 new 由此收敛为一次 mount 调用。
 */
export function assembleMemoryAdapter(deps: {
  memoryRuntime: MemoryRuntime
  configService: ConfigService
  workspaceRuntime: WorkspaceRuntime
}) {
  const { memoryRuntime, configService, workspaceRuntime } = deps
  const memoryAdapter = mountMemoryAdapter({
    domain: memoryRuntime.memoryDomainService,
    idleSignal: createDesktopMemoryHostIdleSignal(),
    config: {
      isEnabled: () => configService.systemConfig.memory.enabled,
      isBackgroundGrowthEnabled: () => configService.systemConfig.memory.backgroundGrowthEnabled,
      allowBatteryGrowth: () => configService.systemConfig.memory.allowBatteryGrowth,
      isAutomaticDeepRecallEnabled: () =>
        configService.systemConfig.memory.automaticDeepRecallEnabled,
      isChatCaptureEnabled: () => configService.systemConfig.memory.capture.chat,
      isWorkspaceCaptureEnabled: () => configService.systemConfig.memory.capture.workspace,
      isComputerUseCaptureEnabled: () => configService.systemConfig.memory.capture.computerUse,
      isExecutionCaptureEnabled: () => configService.systemConfig.memory.capture.execution,
    },
    hostContext: {
      // gate2 的 scopes 与 gate1 的空间白名单同底反查，避免两处各自硬编码漂移。
      turnContextScopes: resolveTurnContextSourceScopes('memory.recall'),
      resolveScope: ({ sessionId, workspaceRoot, contextId }) =>
        resolveDesktopMemoryHostScope({
          scope:
            contextId && Object.values(WorkspaceSpaceKind).includes(contextId as WorkspaceSpaceKind)
              ? (contextId as WorkspaceSpaceKind)
              : undefined,
          browserModeActive: workspaceRuntime.workspaceRootService.isBrowserModeActive(sessionId),
          browserSiteUrl:
            workspaceRuntime.workspaceRootService.getBrowserSiteContext(sessionId)?.url,
          activeProjectRoot:
            workspaceRoot ?? workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
        }),
      environmentContextBlockOpenTag: '<environment-context>',
    },
  })
  return { memoryAdapter }
}
