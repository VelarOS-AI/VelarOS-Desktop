import type { CloudAccountSnapshot } from '@velaros-ai/core/types'

import type { ConfigService } from '../../config/Service'
import type { VelarHookCommandGateway } from '../../hooks/VelarHookCommandGateway'
import { PetButlerService } from '../../pet/PetButlerService'
import { PetProactiveCompanionService } from '../../pet/PetProactiveCompanionService'
import type { ScheduledTaskService } from '../../scheduler/ScheduledTaskService'
import { storagePathService } from '../../storage/core/PathService'
import { PetProactiveStateStore } from '../../storage/pet/PetProactiveStateStore'
import type { SystemRuntimeDesktopActions } from '../../system/Runtime'
import { bindPetButlerControl } from '../../tools/collections/builtin/PetButler.tool'
import type { ExecutionRuntime, MemoryRuntime } from '../RuntimeTypes'

/**
 * 桌宠管家：pet_* 工具经模块级绑定直调命令网关（先例 flag_task）；
 * 聊天走 Pet_Chat IPC，headless 执行，回复推回宠物窗，不产生正式会话。
 * 主动陪伴的观察/策略/冷却/发声控制器一并在此装配并启动。
 */
export function assemblePet(deps: {
  executionRuntime: ExecutionRuntime
  configService: ConfigService
  memoryRuntime: MemoryRuntime
  scheduledTaskService: ScheduledTaskService
  velarHookCommandGateway: VelarHookCommandGateway
  desktopActions: SystemRuntimeDesktopActions
  getCurrentCloudAccountSnapshot: () => Nullable<CloudAccountSnapshot>
}) {
  const {
    executionRuntime,
    configService,
    memoryRuntime,
    scheduledTaskService,
    velarHookCommandGateway,
    desktopActions,
    getCurrentCloudAccountSnapshot,
  } = deps
  bindPetButlerControl((command) => velarHookCommandGateway.execute(command))
  const petButlerService = new PetButlerService(
    executionRuntime.soloExecutionService,
    configService,
    memoryRuntime.memoryDomainService,
    {
      sendReply: (event) => desktopActions.sendPetChatReply?.(event),
      isMemoryEnabled: () => configService.systemConfig.memory.enabled,
      ownerDisplayName: () => getCurrentCloudAccountSnapshot()?.account.displayName ?? '',
    }
  )
  petButlerService.registerIpcHandlers()
  const petProactiveCompanionService = new PetProactiveCompanionService({
    memoryDomain: memoryRuntime.memoryDomainService,
    scheduledTasks: scheduledTaskService,
    stateStore: new PetProactiveStateStore(storagePathService.getPetProactiveStatePath()),
    getConfig: () => configService.systemConfig.proactiveCompanion,
    isMemoryEnabled: () => configService.systemConfig.memory.enabled,
    isPetEnabled: () => desktopActions.isPetWindowEnabled?.() === true,
    isBusy: () => petButlerService.isBusy,
    deliver: async (message, speak) => {
      await desktopActions.openPetWindow?.({
        greeting: message,
        greetingAutoDismissMs: 12_000,
        wakeBeforeGreeting: true,
        speakGreeting: speak,
      })
    },
  })
  petProactiveCompanionService.start()
  return { petProactiveCompanionService }
}
