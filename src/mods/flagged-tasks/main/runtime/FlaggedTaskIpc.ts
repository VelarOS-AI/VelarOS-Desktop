/**
 * FlaggedTaskIpc — 建议任务卡 IPC 注册适配器。
 *
 * 镜像 {@link SchedulerIpc} 的结构：adapter 只声明通道并转发到
 * {@link FlaggedTaskService}；状态推送由 service 在 mutation 后主动广播
 * Chat_FlaggedTaskChanged。
 */
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../../../../main/platform/adapters/ipc'

import type { FlaggedTaskService } from './FlaggedTaskService'

class FlaggedTaskIpc extends IpcEndpoint {
  constructor(private readonly flaggedTaskService: FlaggedTaskService) {
    super()
  }

  protected registerHandlers(): void {
    this.handleResult(IpcChannel.Chat_FlaggedTaskList, (_event, request) =>
      this.flaggedTaskService.listBySourceSession(request.sessionId)
    )
    this.handleResult(IpcChannel.Chat_FlaggedTaskListAll, () => this.flaggedTaskService.listAll())
    this.handleResult(IpcChannel.Chat_FlaggedTaskListByRoot, (_event, request) =>
      this.flaggedTaskService.listByWorkspaceRoot(request.workspaceRoot ?? null)
    )
    this.handleResult(IpcChannel.Chat_FlaggedTaskDetail, (_event, request) =>
      this.flaggedTaskService.getDetail(request.taskId)
    )
    this.handleResult(IpcChannel.Chat_FlaggedTaskAccept, (_event, request) =>
      this.flaggedTaskService.accept(request.taskId)
    )
    this.handleResult(IpcChannel.Chat_FlaggedTaskAcceptMany, (_event, request) =>
      this.flaggedTaskService.acceptMany(request.taskIds)
    )
    this.handleResult(IpcChannel.Chat_FlaggedTaskDismiss, (_event, request) =>
      this.flaggedTaskService.dismiss(request.taskId)
    )
    this.handleResult(IpcChannel.Chat_FlaggedTaskRestore, (_event, request) =>
      this.flaggedTaskService.restore(request.taskId)
    )
  }
}

export { FlaggedTaskIpc }
