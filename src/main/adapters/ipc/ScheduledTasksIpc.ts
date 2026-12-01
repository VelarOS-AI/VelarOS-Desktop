import { IpcChannel } from '@velaros/ipc'

import type { ScheduledTaskService } from '../../application/services/ScheduledTaskService'

import { type IpcAdapter, IpcEndpoint } from './IpcEndpoint'

class ScheduledTasksIpc extends IpcEndpoint {
  constructor(private readonly service: ScheduledTaskService) {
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
export function createScheduledTasksIpc(service: ScheduledTaskService): IpcAdapter {
  return new ScheduledTasksIpc(service)
}
