import { CommandHelper } from '../storage/commands/Helpers'
import { CommandRunner } from './CommandRunner'
import { DirectoryEntries } from './FileEntries'
import { DirectoryListing } from './DirectoryListing'
import { FileOperations } from './FileOperations'
import { SearchIndex } from './SearchIndex'
import { PathResolver } from './PathResolver'
import { TerminalSessions } from './TerminalSessions'

interface WorkbenchParts {
  directories: DirectoryListing
  files: FileOperations
  search: SearchIndex
  commands: CommandRunner
  terminal: TerminalSessions
}

function createWorkbenchParts(): WorkbenchParts {
  const paths = new PathResolver()
  const entries = new DirectoryEntries(paths)
  const commandHelper = new CommandHelper()

  return {
    directories: new DirectoryListing(paths, entries),
    files: new FileOperations(paths, entries),
    search: new SearchIndex(paths, entries),
    commands: new CommandRunner(paths, commandHelper),
    terminal: new TerminalSessions(paths, commandHelper),
  }
}

export { createWorkbenchParts }
export type { WorkbenchParts }
