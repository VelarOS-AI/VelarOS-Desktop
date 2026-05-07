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
} from '@shared/types'
import { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import { WorkbenchCommandService } from './WorkbenchCommandService'
import { WorkbenchDirectoryEntryHelper } from './WorkbenchDirectoryEntryHelper'
import { WorkbenchDirectoryListingService } from './WorkbenchDirectoryListingService'
import { WorkbenchFileOperationService } from './WorkbenchFileOperationService'
import { WorkbenchPathResolver } from './WorkbenchPathResolver'
import { WorkbenchSearchIndexService } from './WorkbenchSearchIndexService'
import { WorkbenchTerminalService } from './WorkbenchTerminalService'

class WorkbenchService {
  private readonly pathResolver = new WorkbenchPathResolver()
  private readonly entryHelper = new WorkbenchDirectoryEntryHelper(this.pathResolver)
  private readonly commandHelper = new WorkspaceCommandHelper()
  private readonly directoryListingService = new WorkbenchDirectoryListingService(
    this.pathResolver,
    this.entryHelper
  )
  private readonly commandService = new WorkbenchCommandService(
    this.pathResolver,
    this.commandHelper
  )
  private readonly searchIndexService = new WorkbenchSearchIndexService(
    this.pathResolver,
    this.entryHelper
  )
  private readonly fileOperationService = new WorkbenchFileOperationService(
    this.pathResolver,
    this.entryHelper
  )
  private readonly terminalService = new WorkbenchTerminalService(
    this.pathResolver,
    this.commandHelper
  )

  async listDirectory(
    request: WorkbenchListDirectoryRequest
  ): Promise<WorkbenchListDirectoryResult> {
    return this.directoryListingService.listDirectory(request)
  }

  async readFile(request: WorkbenchReadFileRequest): Promise<WorkbenchReadFileResult> {
    return this.fileOperationService.readFile(request)
  }

  async indexProject(request: WorkbenchIndexProjectRequest): Promise<WorkbenchIndexProjectResult> {
    return this.searchIndexService.indexProject(request)
  }

  async saveFile(request: WorkbenchSaveFileRequest): Promise<WorkbenchSaveFileResult> {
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
    return this.commandService.runCommand(request, onOutput)
  }

  async startTerminalSession(
    request: WorkbenchTerminalStartRequest,
    onOutput: (event: WorkbenchTerminalOutputEvent) => void
  ): Promise<WorkbenchTerminalStartResult> {
    return this.terminalService.startTerminalSession(request, onOutput)
  }

  writeTerminalInput(request: WorkbenchTerminalInputRequest): void {
    this.terminalService.writeTerminalInput(request)
  }

  stopTerminalSession(request: WorkbenchTerminalStopRequest): void {
    this.terminalService.stopTerminalSession(request)
  }
}

export { WorkbenchService }
