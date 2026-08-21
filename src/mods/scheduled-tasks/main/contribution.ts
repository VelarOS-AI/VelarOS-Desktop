import { cloudSessionAccess } from '../../../main/account/CloudSessionAccess'
import { defineDesktopModMainContribution } from '../../mainRegistry'
import { ScheduledTasksModId } from '../manifest'

import { SchedulerIpc } from './runtime/Ipc'
import { ScheduleRuleGenerator } from './runtime/ScheduleRuleGenerator'

export const ScheduledTasksModMainContribution = defineDesktopModMainContribution({
  modId: ScheduledTasksModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'scheduled-tasks.runtime',
      create: (services) =>
        services.scheduledTaskService
          ? new SchedulerIpc(
              services.scheduledTaskService,
              new ScheduleRuleGenerator(services.configService, {
                modelResolver: services.executionRuntime.agentModelResolver,
              })
            )
          : null,
    },
  ],
  lifecycle: [
    {
      id: 'scheduled-tasks.runtime',
      onActivated: (services) => {
        if (cloudSessionAccess.authenticated) services.scheduledTaskService?.start()
      },
      onDisabled: (services) => {
        services.scheduledTaskService?.pause('定时任务 Mod 已停用。')
      },
      onUninstalled: (services) => {
        services.scheduledTaskService?.stop()
      },
    },
  ],
  kernelModules: [],
  capabilities: [],
})
