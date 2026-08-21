import { CommandHelper } from '@main/host/commands/CommandHelper'

import { CommandRunner } from './CommandRunner'
import { DirectoryListing } from './DirectoryListing'
import { DirectoryEntries } from './FileEntries'
import { ProjectFileReader } from './FileReader'
import { PathResolver } from './PathResolver'
import { SearchIndex } from './SearchIndex'

interface ProjectSurfaceParts {
  directories: DirectoryListing
  files: ProjectFileReader
  search: SearchIndex
  commands: CommandRunner
}

function createProjectSurfaceParts(): ProjectSurfaceParts {
  const paths = new PathResolver()
  const entries = new DirectoryEntries(paths)
  const commandHelper = new CommandHelper()

  return {
    directories: new DirectoryListing(paths, entries),
    files: new ProjectFileReader(paths),
    search: new SearchIndex(paths, entries),
    commands: new CommandRunner(paths, commandHelper),
  }
}

export { createProjectSurfaceParts }
export type { ProjectSurfaceParts }
