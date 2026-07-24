import type {
  WorkbenchIndexProjectResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchProjectAiIndexStatus,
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
import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { WorkspaceCollaborationCoordinator } from '../collaboration'

import type { WorkbenchParts } from './Parts'
import { createWorkbenchParts } from './Parts'
import type { ProjectMemoryLifecycle } from './ProjectMemoryLifecycle'

/**
 * Workbench 应用服务门面（desktop 项目区终形收窄面）。
 *
 * 只承载轻量代码查看侧边栏的纯读能力（目录列表 / 读文件 / 双搜索）、聊天命令控制台的
 * 一次性命令运行,以及 codegraph 后端索引调度。编辑性 / IDE 级方法（保存 / 变更 / 语言
 * 服务 / 终端交互 / 内联补全 / 本地历史读取）随内嵌 workbench 摘除整体退役——本地历史
 * 写入(LocalHistoryStore)与 TypeScriptProjectHost 属 agent 链后端,不在此门面,原样保留。
 */
class WorkbenchService {
  private readonly parts: WorkbenchParts
  private readonly timers = new TimerScope({ name: 'WorkbenchService' })

  constructor(
    private readonly projectMemoryLifecycle: ProjectMemoryLifecycle,
    workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator
  ) {
    this.parts = createWorkbenchParts(workspaceCollaborationCoordinator)
  }

  public async listDirectory(
    request: WorkbenchListDirectoryRequest
  ): Promise<WorkbenchListDirectoryResult> {
    // 列目录只走 directory service，避免文件操作服务承担树遍历职责。
    return this.parts.directories.listDirectory(request)
  }

  public async readFile(request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> {
    // readFile 会处理最大读取长度、二进制判断和 mtime 信息。
    return this.parts.files.readFile(request)
  }

  public async startProjectAiIndex(
    request: WorkbenchStartProjectAiIndexRequest
  ): Promise<WorkbenchStartProjectAiIndexResult> {
    const currentStatus = await this.getProjectAiIndexStatus(request.projectRoot)
    if (this.canSyncExistingCodeGraph(currentStatus)) {
      this.projectMemoryLifecycle.scheduleProjectCodeGraphSync(currentStatus.projectRoot)
      return {
        projectIndex: this.createScheduledProjectIndexResult(request, currentStatus),
        status: currentStatus,
        scheduled: true,
      }
    }
    if (request.syncOnlyIfIndexed)
      return {
        projectIndex: this.createScheduledProjectIndexResult(request, currentStatus),
        status: currentStatus,
        scheduled: false,
      }

    const status = await this.projectMemoryLifecycle.beginProjectIndex(request.projectRoot)
    this.runProjectAiIndexInBackground(request)

    return {
      projectIndex: this.createScheduledProjectIndexResult(request, status),
      status,
      scheduled: true,
    }
  }

  private async getProjectAiIndexStatus(projectRoot: string): Promise<WorkbenchProjectAiIndexStatus> {
    return this.projectMemoryLifecycle.getProjectAiIndexStatus(projectRoot)
  }

  private runProjectAiIndexInBackground(request: WorkbenchStartProjectAiIndexRequest): void {
    this.timers.after(0, () => {
      void this.parts.search
        .indexProject(request)
        .then((projectIndex) => {
          this.projectMemoryLifecycle.scheduleProjectIndex(projectIndex, {
            force: !!request.force,
            forceCodeGraph: !!request.forceCodeGraph,
          })
        })
        .catch((error) => {
          void this.projectMemoryLifecycle.failProjectIndex(request.projectRoot, error)
        })
    })
  }

  private createScheduledProjectIndexResult(
    request: WorkbenchStartProjectAiIndexRequest,
    status: WorkbenchProjectAiIndexStatus
  ): WorkbenchIndexProjectResult {
    return {
      projectRoot: status.projectRoot,
      path: request.path ?? '.',
      files: [],
      scannedFiles: status.scannedFiles,
      skippedFiles: status.skippedFiles,
      truncated: false,
    }
  }

  private canSyncExistingCodeGraph(status: WorkbenchProjectAiIndexStatus): boolean {
    return status.status === 'ready' && !!status.codeIndex?.initialized
  }

  public async searchEntries(
    request: WorkbenchSearchEntriesRequest
  ): Promise<WorkbenchSearchEntriesResult> {
    return this.parts.search.searchEntries(request)
  }

  public async searchContent(
    request: WorkbenchSearchContentRequest
  ): Promise<WorkbenchSearchContentResult> {
    return this.parts.search.searchContent(request)
  }

  public async runCommand(
    request: WorkbenchRunCommandRequest,
    onOutput?: (event: WorkbenchRunCommandOutputEvent) => void
  ): Promise<WorkbenchRunCommandResult> {
    // runCommand 是一次性命令；交互式终端已随内嵌 workbench 退役。
    return this.parts.commands.runCommand(request, onOutput)
  }
}

export { WorkbenchService }
