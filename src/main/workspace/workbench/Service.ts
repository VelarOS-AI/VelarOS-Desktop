import { ProjectAiRulesPrompt, ProjectAiRulesSourceLabels } from '@velaros/agent-runtime'
import { Log } from '@velaros/core'
import type {
  WorkbenchCreateEntryRequest,
  WorkbenchDeleteEntryRequest,
  WorkbenchDeleteEntryResult,
  WorkbenchEntryMutationResult,
  WorkbenchGetCodeGraphRequest,
  WorkbenchGetCodeGraphResult,
  WorkbenchIndexProjectRequest,
  WorkbenchIndexProjectResult,
  WorkbenchInlineCompletionRequest,
  WorkbenchInlineCompletionResult,
  WorkbenchLanguageServiceCompletionResult,
  WorkbenchLanguageServiceDefinitionResult,
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServiceDocumentHighlightsResult,
  WorkbenchLanguageServiceDocumentSymbolsResult,
  WorkbenchLanguageServiceFormatResult,
  WorkbenchLanguageServiceHoverQueryResult,
  WorkbenchLanguageServiceInlayHintsRequest,
  WorkbenchLanguageServiceInlayHintsResult,
  WorkbenchLanguageServicePositionRequest,
  WorkbenchLanguageServiceReferencesResult,
  WorkbenchLanguageServiceRenameRequest,
  WorkbenchLanguageServiceRenameResult,
  WorkbenchLanguageServiceRequest,
  WorkbenchLanguageServiceResolveResult,
  WorkbenchLanguageServiceSignatureHelpQueryResult,
  WorkbenchListDirectoryRequest,
  WorkbenchListDirectoryResult,
  WorkbenchListLocalHistoryRequest,
  WorkbenchListLocalHistoryResult,
  WorkbenchMoveEntryRequest,
  WorkbenchMoveEntryResult,
  WorkbenchProjectAiIndexStatus,
  WorkbenchProjectAiIndexStatusRequest,
  WorkbenchProjectAiRulesRequest,
  WorkbenchProjectAiRulesResult,
  WorkbenchReadFileRequest,
  WorkbenchReadFileResult,
  WorkbenchReadLocalHistorySnapshotRequest,
  WorkbenchReadLocalHistorySnapshotResult,
  WorkbenchRenameEntryRequest,
  WorkbenchReportAgentWorkspaceSignalsRequest,
  WorkbenchRestoreDeletedEntryRequest,
  WorkbenchRestoreDeletedEntryResult,
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
  WorkbenchSaveFileRequest,
  WorkbenchSaveFileResult,
  WorkbenchSearchContentRequest,
  WorkbenchSearchContentResult,
  WorkbenchSearchEntriesRequest,
  WorkbenchSearchEntriesResult,
  WorkbenchStartProjectAiIndexRequest,
  WorkbenchStartProjectAiIndexResult,
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { ConfigService } from '../../config/Service'
import type { WorkspaceCollaborationCoordinator } from '../collaboration'
import type { WorkspaceAgentSignalsCoordinator } from '../domain/signals'

import { InlineCompletionGenerator } from './InlineCompletion'
import type { WorkbenchParts } from './Parts'
import { createWorkbenchParts } from './Parts'
import type { ProjectMemoryLifecycle } from './ProjectMemoryLifecycle'

/**
 * Workbench 应用服务门面。
 *
 * Workbench 相关能力拆成多个小服务：目录列表、文件操作、搜索索引、
 * 命令运行和终端会话。这个门面让 IPC 适配器只依赖一个对象。
 */
class WorkbenchService {
  private readonly log = Log.tag('WorkbenchService')
  private readonly parts: WorkbenchParts
  private readonly projectAiRulesPrompt = new ProjectAiRulesPrompt()
  private readonly timers = new TimerScope({ name: 'WorkbenchService' })
  private readonly inlineCompletion: InlineCompletionGenerator

  constructor(
    private readonly workspaceAgentSignals: WorkspaceAgentSignalsCoordinator,
    private readonly projectMemoryLifecycle: ProjectMemoryLifecycle,
    configService: ConfigService,
    workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator
  ) {
    this.parts = createWorkbenchParts(workspaceCollaborationCoordinator)
    this.inlineCompletion = new InlineCompletionGenerator(configService)
  }

  /** 订阅当前项目 AI 索引状态变更。 */
  public addProjectAiIndexStatusListener(
    listener: (status: WorkbenchProjectAiIndexStatus) => void
  ): () => void {
    return this.projectMemoryLifecycle.addStatusListener(listener)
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

  /** 生成编辑器 Tab 内联补全；任何失败都返回空补全，不打断编辑。 */
  public async getInlineCompletion(
    request: WorkbenchInlineCompletionRequest
  ): Promise<WorkbenchInlineCompletionResult> {
    return this.inlineCompletion.generate(request)
  }

  public async indexProject(
    request: WorkbenchIndexProjectRequest
  ): Promise<WorkbenchIndexProjectResult> {
    // 索引是 Workbench 内搜索的预热步骤，不改变文件内容。
    return this.parts.search.indexProject(request)
  }

  public async startProjectAiIndex(
    request: WorkbenchStartProjectAiIndexRequest
  ): Promise<WorkbenchStartProjectAiIndexResult> {
    const currentStatus = await this.getProjectAiIndexStatus({
      projectRoot: request.projectRoot,
    })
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

  public async getProjectAiIndexStatus(
    request: WorkbenchProjectAiIndexStatusRequest
  ): Promise<WorkbenchProjectAiIndexStatus> {
    return this.projectMemoryLifecycle.getProjectAiIndexStatus(request.projectRoot)
  }

  public async getProjectAiRules(
    request: WorkbenchProjectAiRulesRequest
  ): Promise<WorkbenchProjectAiRulesResult> {
    const context = await this.projectAiRulesPrompt.getProjectAiRulesContext(request.projectRoot, {
      maxFileBytes: 16_000,
      maxTotalChars: 32_000,
    })

    return {
      projectRoot: request.projectRoot,
      files:
        context?.files.map((file) => ({
          source: file.source,
          sourceLabel: ProjectAiRulesSourceLabels[file.source],
          relativePath: file.relativePath,
          content: file.content,
          truncated: file.truncated,
        })) ?? [],
      totalChars: context?.totalChars ?? 0,
      truncatedFiles: context?.truncatedFiles ?? 0,
      omittedFiles: context?.omittedFiles ?? 0,
    }
  }

  public async getCodeGraph(
    request: WorkbenchGetCodeGraphRequest
  ): Promise<WorkbenchGetCodeGraphResult> {
    // 文件依赖图供 Workbench 可视化；仅对已激活项目返回数据（生命周期内部门控）。
    return this.projectMemoryLifecycle.getCodeGraph(request)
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

  public async saveFile(request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> {
    // 保存文件走冲突检查，避免覆盖掉编辑器外部的改动。
    const result = await this.parts.files.saveFile(request)
    this.synchronizeLanguageServiceFile(result.projectRoot, result.path, result.content)
    return result
  }

  public saveFileSync(request: WorkbenchSaveFileRequest): WorkbenchSaveFileResult {
    // beforeunload 兜底路径：同步落盘，仍走同样的冲突检查。
    const result = this.parts.files.saveFileSync(request)
    this.synchronizeLanguageServiceFile(result.projectRoot, result.path, result.content)
    return result
  }

  public listLocalHistory(
    request: WorkbenchListLocalHistoryRequest
  ): WorkbenchListLocalHistoryResult {
    return this.parts.files.listLocalHistory(request)
  }

  public readLocalHistorySnapshot(
    request: WorkbenchReadLocalHistorySnapshotRequest
  ): WorkbenchReadLocalHistorySnapshotResult {
    return this.parts.files.readLocalHistorySnapshot(request)
  }

  public async createEntry(
    request: WorkbenchCreateEntryRequest
  ): Promise<WorkbenchEntryMutationResult> {
    const result = await this.parts.files.createEntry(request)
    this.invalidateLanguageServiceProject(result.projectRoot)
    return result
  }

  public async renameEntry(
    request: WorkbenchRenameEntryRequest
  ): Promise<WorkbenchEntryMutationResult> {
    const result = await this.parts.files.renameEntry(request)
    this.invalidateLanguageServiceProject(result.projectRoot)
    return result
  }

  public async moveEntry(request: WorkbenchMoveEntryRequest): Promise<WorkbenchMoveEntryResult> {
    const result = await this.parts.files.moveEntry(request)
    this.invalidateLanguageServiceProject(result.projectRoot)
    return result
  }

  public async deleteEntry(
    request: WorkbenchDeleteEntryRequest
  ): Promise<WorkbenchDeleteEntryResult> {
    const result = await this.parts.files.deleteEntry(request)
    this.invalidateLanguageServiceProject(result.projectRoot)
    return result
  }

  public async restoreDeletedEntry(
    request: WorkbenchRestoreDeletedEntryRequest
  ): Promise<WorkbenchRestoreDeletedEntryResult> {
    const result = await this.parts.files.restoreDeletedEntry(request)
    this.invalidateLanguageServiceProject(result.projectRoot)
    return result
  }

  private synchronizeLanguageServiceFile(projectRoot: string, path: string, content: string): void {
    void this.parts.languageServices
      .synchronizeProjectFile({ projectRoot, path, content })
      .catch((error) => {
        this.log.debug('同步 Workbench 语言服务文件缓存失败', { projectRoot, path, error })
      })
  }

  private invalidateLanguageServiceProject(projectRoot: string): void {
    void this.parts.languageServices.invalidateProject({ projectRoot }).catch((error) => {
      this.log.debug('刷新 Workbench 语言服务项目缓存失败', { projectRoot, error })
    })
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

  public async resolveLanguageService(
    request: WorkbenchLanguageServiceRequest
  ): Promise<WorkbenchLanguageServiceResolveResult> {
    return this.parts.languageServices.resolveLanguageService(request)
  }

  public async getLanguageServiceDefinition(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceDefinitionResult> {
    return this.parts.languageServices.getDefinition(request)
  }

  public async getLanguageServiceCompletions(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceCompletionResult> {
    return this.parts.languageServices.getCompletions(request)
  }

  public async getLanguageServiceDiagnostics(
    request: WorkbenchLanguageServiceRequest
  ): Promise<WorkbenchLanguageServiceDiagnosticsResult> {
    return this.parts.languageServices.getDiagnostics(request)
  }

  public async getLanguageServiceRename(
    request: WorkbenchLanguageServiceRenameRequest
  ): Promise<WorkbenchLanguageServiceRenameResult> {
    return this.parts.languageServices.getRename(request)
  }

  public async getLanguageServiceHover(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceHoverQueryResult> {
    return this.parts.languageServices.getHover(request)
  }

  public async getLanguageServiceReferences(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceReferencesResult> {
    return this.parts.languageServices.getReferences(request)
  }

  public async getLanguageServiceSignatureHelp(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceSignatureHelpQueryResult> {
    return this.parts.languageServices.getSignatureHelp(request)
  }

  public async getLanguageServiceFormat(
    request: WorkbenchLanguageServiceRequest
  ): Promise<WorkbenchLanguageServiceFormatResult> {
    return this.parts.languageServices.getFormat(request)
  }

  public async getLanguageServiceDocumentSymbols(
    request: WorkbenchLanguageServiceRequest
  ): Promise<WorkbenchLanguageServiceDocumentSymbolsResult> {
    return this.parts.languageServices.getDocumentSymbols(request)
  }

  public async getLanguageServiceDocumentHighlights(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceDocumentHighlightsResult> {
    return this.parts.languageServices.getDocumentHighlights(request)
  }

  public async getLanguageServiceInlayHints(
    request: WorkbenchLanguageServiceInlayHintsRequest
  ): Promise<WorkbenchLanguageServiceInlayHintsResult> {
    return this.parts.languageServices.getInlayHints(request)
  }

  public async runCommand(
    request: WorkbenchRunCommandRequest,
    onOutput?: (event: WorkbenchRunCommandOutputEvent) => void
  ): Promise<WorkbenchRunCommandResult> {
    // runCommand 是一次性命令；持续交互请使用 terminal session。
    return this.parts.commands.runCommand(request, onOutput)
  }

  public async startTerminalSession(
    request: WorkbenchTerminalStartRequest,
    onOutput: (event: WorkbenchTerminalOutputEvent) => void
  ): Promise<WorkbenchTerminalStartResult> {
    // terminal session 会保留进程句柄，后续 write/stop 通过 sessionId 定位。
    return this.parts.terminal.startTerminalSession(request, onOutput)
  }

  public writeTerminalInput(request: WorkbenchTerminalInputRequest): void {
    // 输入只转发到已存在的终端 session。
    this.parts.terminal.writeTerminalInput(request)
  }

  public stopTerminalSession(request: WorkbenchTerminalStopRequest): void {
    // 停止终端时由 terminal service 负责 kill/cleanup。
    this.parts.terminal.stopTerminalSession(request)
  }

  /** Workbench UI → Agent：记录当前焦点文件与选区（绝对 root + 相对 path）。 */
  public reportAgentWorkspaceSignals(request: WorkbenchReportAgentWorkspaceSignalsRequest): void {
    this.workspaceAgentSignals.recordFromWorkbench(request)
  }

  /** 进程退出前关闭持久终端，并回收独立的语言服务 worker。 */
  public async closeAllTerminalSessions(): Promise<void> {
    await Promise.all([
      this.parts.terminal.closeAllSessions(),
      this.parts.languageServices.dispose(),
    ])
  }

  /** 账号被锁定时仅停止终端；语言服务保留，重新登录后仍可继续使用 Workbench。 */
  public async stopAllTerminalSessions(): Promise<void> {
    await this.parts.terminal.closeAllSessions()
  }
}

export { WorkbenchService }
