import type { IpcMainInvokeEvent } from 'electron'

import type {
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchSearchContentRequest,
  WorkbenchSearchContentResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchStartProjectAiIndexRequest,
  WorkbenchStartProjectAiIndexResult,
} from '@velaros/core/types'
import { IpcChannel } from '@velaros/ipc'

import { IpcEndpoint } from '../ipc/Base'
import { typedIpc } from '../ipc/TypedIpc'

import type { WorkbenchService } from './workbench/Service'

/**
 * Workbench IPC 适配器（desktop 项目区终形收窄面）。
 *
 * 只保留轻量代码查看侧边栏的纯读通道（列目录 / 读文件 / 双搜索）、聊天命令控制台的
 * runCommand,以及 codegraph 后端同步触发。编辑性 / IDE 级通道（保存 / 变更 / 语言服务 /
 * 终端 / 内联补全 / 本地历史 / 语法下载 / 编辑器命令桥）随内嵌 workbench 摘除整体退役,
 * IDE 能力归 workbench 独立产品。
 */
class WorkbenchIpc extends IpcEndpoint {
  constructor(private readonly workbenchService: WorkbenchService) {
    super()
  }

  /** 注册 Workbench_* IPC channel。 */
  protected registerHandlers(): void {
    // ─── 文件树和文件内容（纯读） ─────────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_ListDirectory,
      (_event, request: WorkbenchListDirectoryRequest): Promise<WorkbenchListDirectoryResult> =>
        this.workbenchService.listDirectory(request)
    )

    this.handleResult(
      IpcChannel.Workbench_ReadFile,
      (_event, request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> =>
        this.workbenchService.readFile(request)
    )

    this.handleResult(
      IpcChannel.Workbench_SearchEntries,
      (_event, request: WorkbenchSearchEntriesRequest): Promise<WorkbenchSearchEntriesResult> =>
        this.workbenchService.searchEntries(request)
    )

    this.handleResult(
      IpcChannel.Workbench_SearchContent,
      (_event, request: WorkbenchSearchContentRequest): Promise<WorkbenchSearchContentResult> =>
        this.workbenchService.searchContent(request)
    )

    // ─── codegraph 后端同步触发（agent 链,聊天跑完自动 sync） ────────────
    this.handleResult(
      IpcChannel.Workbench_StartProjectAiIndex,
      (
        _event,
        request: WorkbenchStartProjectAiIndexRequest
      ): Promise<WorkbenchStartProjectAiIndexResult> =>
        this.workbenchService.startProjectAiIndex(request)
    )

    // ─── 命令运行（聊天命令控制台） ──────────────────────────────────────
    this.handleResult(
      IpcChannel.Workbench_RunCommand,
      (
        event: IpcMainInvokeEvent,
        request: WorkbenchRunCommandRequest
      ): Promise<WorkbenchRunCommandResult> =>
        this.workbenchService.runCommand(request, (outputEvent: WorkbenchRunCommandOutputEvent) => {
          if (!event.sender.isDestroyed()) {
            // 命令 stdout/stderr 分片通过单独事件推给发起方窗口。
            typedIpc.renderer.send(event.sender, IpcChannel.Workbench_RunCommandOutput, outputEvent)
          }
        })
    )
  }
}

export { WorkbenchIpc, WorkbenchIpc as WorkbenchIpcAdapter }
