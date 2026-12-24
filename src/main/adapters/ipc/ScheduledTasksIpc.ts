import { IpcChannel } from '@velaros/ipc'

import type { FeatureActivation } from '../../application/runtime/BuiltinFeatureAccess'
import type { ScheduledTaskService } from '../../application/services/ScheduledTaskService'

import { BuiltinFeatureIpc } from './BuiltinFeatureIpc'
import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class ScheduledTasksIpc extends IpcEndpoint {
  constructor(private readonly service: Pick<ScheduledTaskService, 'list' | 'command'>) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.ScheduledTasks_List, () => this.service.list())
    this.handleResult(IpcChannel.ScheduledTasks_Command, (_event, command) =>
      this.service.command(command)
    )
  }
}

/** 安装定时任务的本机 IPC。 */
export function createScheduledTasksIpc(
  service: Pick<ScheduledTaskService, 'list' | 'command'>,
  features: FeatureActivation
): IpcAdapter {
  return new BuiltinFeatureIpc('scheduled-tasks', features, new ScheduledTasksIpc(service))
}
