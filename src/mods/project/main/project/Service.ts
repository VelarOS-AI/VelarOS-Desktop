import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import { AppError } from '@velaros-ai/core/error'

import type {
  WorkspaceProjectCodeGraphSyncRequest,
  WorkspaceProjectCodeGraphSyncResult,
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectCancelCommandRequest,
  WorkspaceProjectCommandRunRequest,
  WorkspaceProjectCommandRunSnapshot,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectRunCommandRequest,
  WorkspaceProjectRunCommandResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
} from '@velaros/ipc'

import type { ProjectCodeIndexLifecycle } from '../code/indexing/ProjectCodeIndexLifecycle'
import type { WorkspaceRunAttribution } from '../snapshot/WorkspaceRunAttribution'

import type { ProjectSurfaceParts } from './Parts'
import { createProjectSurfaceParts } from './Parts'

/**
 * Desktop 聊天页项目表面的窄服务。
 *
 * 只承载轻量文件树、只读文件预览、双搜索、聊天命令台和既有 CodeGraph 同步。
 * 编辑、语言服务、Git 工具窗、终端会话与本地历史全部由独立 Workbench 产品持有。
 */
class ProjectSurfaceService {
  private readonly parts: ProjectSurfaceParts = createProjectSurfaceParts()

  constructor(
    private readonly projectCodeIndexLifecycle: ProjectCodeIndexLifecycle,
    private readonly workspaceRootService: WorkspaceRootServiceApi,
    /** 每轮改动的归属账本：聊天命令台是用户亲手跑的命令，它改的文件不算正在跑的那一轮 Agent 的。 */
    private readonly runAttribution?: WorkspaceRunAttribution
  ) {}

  public async listDirectory(
    request: WorkspaceProjectListDirectoryRequest
  ): Promise<WorkspaceProjectListDirectoryResult> {
    this.assertAuthorizedProject(request)
    return this.parts.directories.listDirectory(request)
  }

  public async readFile(
    request: WorkspaceProjectReadFileRequest
  ): Promise<WorkspaceProjectReadFileResult> {
    this.assertAuthorizedProject(request)
    return this.parts.files.readFile(request)
  }

  public async searchEntries(
    request: WorkspaceProjectSearchEntriesRequest
  ): Promise<WorkspaceProjectSearchEntriesResult> {
    this.assertAuthorizedProject(request)
    return this.parts.search.searchEntries(request)
  }

  public async searchContent(
    request: WorkspaceProjectSearchContentRequest
  ): Promise<WorkspaceProjectSearchContentResult> {
    this.assertAuthorizedProject(request)
    return this.parts.search.searchContent(request)
  }

  public async runCommand(
    request: WorkspaceProjectRunCommandRequest,
    onOutput?: (event: WorkspaceProjectCommandOutputEvent) => void
  ): Promise<WorkspaceProjectRunCommandResult> {
    const requestedProjectRoot = request.projectRoot?.trim()
    const projectRoot = requestedProjectRoot
      ? this.resolveAuthorizedProjectRoot(request.sessionId, requestedProjectRoot)
      : this.workspaceRootService.getExecutionRootPath(request.sessionId)
    const run = (): Promise<WorkspaceProjectRunCommandResult> =>
      this.parts.commands.runCommand({ ...request, projectRoot }, onOutput)
    return this.runAttribution
      ? this.runAttribution.runUserMutation({ workspaceRoot: projectRoot }, run)
      : run()
  }

  public cancelCommand(request: WorkspaceProjectCancelCommandRequest): boolean {
    return this.parts.commands.cancelCommand(request)
  }

  public getCommandRun(
    request: WorkspaceProjectCommandRunRequest,
    onOutput?: (event: WorkspaceProjectCommandOutputEvent) => void
  ): Nullable<WorkspaceProjectCommandRunSnapshot> {
    return this.parts.commands.getCommandRun(request, onOutput)
  }

  public async syncCodeGraph(
    request: WorkspaceProjectCodeGraphSyncRequest
  ): Promise<WorkspaceProjectCodeGraphSyncResult> {
    this.assertAuthorizedProject(request)
    const status = await this.projectCodeIndexLifecycle.getProjectAiIndexStatus(request.projectRoot)
    const scheduled = status.status === 'ready' && !!status.codeIndex?.initialized
    if (scheduled) this.projectCodeIndexLifecycle.scheduleProjectCodeGraphSync(status.projectRoot)

    return {
      projectRoot: status.projectRoot,
      scheduled,
    }
  }

  /** Project Mod 生命周期的 CodeGraph 收尾端口。 */
  public deactivateCodeIntelligence(): Promise<void> {
    return this.projectCodeIndexLifecycle.deactivate()
  }

  private assertAuthorizedProject(request: { sessionId: string; projectRoot: string }): void {
    this.resolveAuthorizedProjectRoot(request.sessionId, request.projectRoot)
  }

  private resolveAuthorizedProjectRoot(sessionId: string, projectRoot: string): string {
    if (this.workspaceRootService.hasKnownUserRoot(sessionId, projectRoot)) return projectRoot

    throw new AppError('PERMISSION', '当前会话未授权访问该项目目录。', undefined, {
      projectRoot,
      sessionId,
    })
  }
}

export { ProjectSurfaceService }
