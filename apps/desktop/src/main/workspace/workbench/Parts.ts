import type { WorkspaceCollaborationCoordinator } from '../collaboration'
import { CommandHelper } from '../storage/commands/Helpers'
import { GitNewFileTracker } from '../storage/git/NewFileTracker'

import { CommandRunner } from './CommandRunner'
import { DirectoryListing } from './DirectoryListing'
import { DirectoryEntries } from './FileEntries'
import { FileOperations } from './FileOperations'
import { WorkbenchLanguageServiceWorkerClient } from './LanguageServiceWorkerClient'
import { PathResolver } from './PathResolver'
import { SearchIndex } from './SearchIndex'
import { TerminalSessions } from './TerminalSessions'

interface WorkbenchParts {
  directories: DirectoryListing
  files: FileOperations
  search: SearchIndex
  languageServices: WorkbenchLanguageServiceWorkerClient
  commands: CommandRunner
  terminal: TerminalSessions
}

function createWorkbenchParts(
  workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator
): WorkbenchParts {
  const paths = new PathResolver()
  const entries = new DirectoryEntries(paths)
  const commandHelper = new CommandHelper()
  const gitNewFileTracker = new GitNewFileTracker()

  return {
    directories: new DirectoryListing(paths, entries),
    files: new FileOperations(paths, entries, gitNewFileTracker, workspaceCollaborationCoordinator),
    search: new SearchIndex(paths, entries),
    languageServices: new WorkbenchLanguageServiceWorkerClient(),
    commands: new CommandRunner(paths, commandHelper),
    terminal: new TerminalSessions(paths, commandHelper),
  }
}

export { createWorkbenchParts }
export type { WorkbenchParts }
