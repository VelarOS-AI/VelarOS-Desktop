import type {
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchCreateEntryRequest,
  WorkbenchRenameEntryRequest,
  WorkbenchMoveEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchEntryMutationResult,
  WorkbenchMoveEntryResult,
  WorkbenchDeleteEntryResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
} from '@shared/types'
import type { WorkspaceAgentSignalsCoordinator } from '../../domain/workspace/agentSignals'
import { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import { WorkbenchCommandService } from './WorkbenchCommandService'
import { WorkbenchDirectoryEntryHelper } from './WorkbenchDirectoryEntryHelper'
import { WorkbenchDirectoryListingService } from './WorkbenchDirectoryListingService'
import { WorkbenchFileOperationService } from './WorkbenchFileOperationService'
import { WorkbenchPathResolver } from './WorkbenchPathResolver'
import { WorkbenchSearchIndexService } from './WorkbenchSearchIndexService'
import { WorkbenchTerminalService } from './WorkbenchTerminalService'

/**
 * Workbench 应用服务门面。
 *
 * Workbench 相关能力拆成多个小服务：目录列表、文件操作、搜索索引、
 * 命令运行和终端会话。这个门面让 IPC 适配器只依赖一个对象。
 */
class WorkbenchService {
  constructor(private readonly workspaceAgentSignals?: WorkspaceAgentSignalsCoordinator) {
    this.fileOperationService = new WorkbenchFileOperationService(
      this.pathResolver,
      this.entryHelper,
    )
  }

  /** 统一解析 Workbench 请求里的 root/path，保护路径边界。 */
  private readonly pathResolver = new WorkbenchPathResolver()
  /** 文件/目录 entry 的展示信息和排序规则。 */
  private readonly entryHelper = new WorkbenchDirectoryEntryHelper(this.pathResolver)
  /** 命令执行底层 helper，Workbench 命令和终端共用。 */
  private readonly commandHelper = new WorkspaceCommandHelper()
  /** 文件树和目录读取。 */
  private readonly directoryListingService = new WorkbenchDirectoryListingService(
    this.pathResolver,
    this.entryHelper
  )
  /** 单次命令运行。 */
  private readonly commandService = new WorkbenchCommandService(
    this.pathResolver,
    this.commandHelper
  )
  /** 项目索引和文件搜索。 */
  private readonly searchIndexService = new WorkbenchSearchIndexService(
    this.pathResolver,
    this.entryHelper
  )
  /** 文件读写、创建、重命名、移动、删除。 */
  private readonly fileOperationService: WorkbenchFileOperationService
  /** 持久终端会话和 stdin/stdout 流。 */
  private readonly terminalService = new WorkbenchTerminalService(
    this.pathResolver,
    this.commandHelper
  )

  async listDirectory(
    request: WorkbenchListDirectoryRequest
  ): Promise<WorkbenchListDirectoryResult> {
    // 列目录只走 directory service，避免文件操作服务承担树遍历职责。
    return this.directoryListingService.listDirectory(request)
  }

  async readFile(request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> {
    // readFile 会处理最大读取长度、二进制判断和 mtime 信息。
    return this.fileOperationService.readFile(request)
  }

  async indexProject(request: WorkbenchIndexProjectRequest): Promise<WorkbenchIndexProjectResult> {
    // 索引是 Workbench 内搜索的预热步骤，不改变文件内容。
    return this.searchIndexService.indexProject(request)
  }

  async saveFile(request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> {
    // 保存文件走冲突检查，避免覆盖掉编辑器外部的改动。
    return this.fileOperationService.saveFile(request)
  }

  async createEntry(request: WorkbenchCreateEntryRequest): Promise<WorkbenchEntryMutationResult> {
    return this.fileOperationService.createEntry(request)
  }

  async renameEntry(request: WorkbenchRenameEntryRequest): Promise<WorkbenchEntryMutationResult> {
    return this.fileOperationService.renameEntry(request)
  }

  async moveEntry(request: WorkbenchMoveEntryRequest): Promise<WorkbenchMoveEntryResult> {
    return this.fileOperationService.moveEntry(request)
  }

  async deleteEntry(request: WorkbenchDeleteEntryRequest): Promise<WorkbenchDeleteEntryResult> {
    return this.fileOperationService.deleteEntry(request)
  }

  async searchEntries(
    request: WorkbenchSearchEntriesRequest
  ): Promise<WorkbenchSearchEntriesResult> {
    return this.searchIndexService.searchEntries(request)
  }

  async runCommand(
    request: WorkbenchRunCommandRequest,
    onOutput?: (event: WorkbenchRunCommandOutputEvent) => void
  ): Promise<WorkbenchRunCommandResult> {
    // runCommand 是一次性命令；持续交互请使用 terminal session。
    return this.commandService.runCommand(request, onOutput)
  }

  async startTerminalSession(
    request: WorkbenchTerminalStartRequest,
    onOutput: (event: WorkbenchTerminalOutputEvent) => void
  ): Promise<WorkbenchTerminalStartResult> {
    // terminal session 会保留进程句柄，后续 write/stop 通过 sessionId 定位。
    return this.terminalService.startTerminalSession(request, onOutput)
  }

  writeTerminalInput(request: WorkbenchTerminalInputRequest): void {
    // 输入只转发到已存在的终端 session。
    this.terminalService.writeTerminalInput(request)
  }

  stopTerminalSession(request: WorkbenchTerminalStopRequest): void {
    // 停止终端时由 terminal service 负责 kill/cleanup。
    this.terminalService.stopTerminalSession(request)
  }

  /** Workbench UI → Agent：记录当前焦点文件与选区（绝对 root + 相对 path）。 */
  reportAgentWorkspaceSignals(request: WorkbenchReportAgentWorkspaceSignalsRequest): void {
    if (!this.workspaceAgentSignals) {
      return
    }

    this.workspaceAgentSignals.recordFromWorkbench(request)
  }

  /**
   * 进程退出前关闭所有持久终端会话；先 SIGTERM 让 shell 自行清理，超时后 SIGKILL。
   */
  async closeAllTerminalSessions(): Promise<void> {
    await this.terminalService.closeAllSessions()
  }
}

export { WorkbenchService }
