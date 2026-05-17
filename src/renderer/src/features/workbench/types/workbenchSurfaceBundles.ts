import type {
  WorkbenchDirectoryEntry,
  WorkbenchReadFileResult,
  WorkbenchRunCommandResult,
} from '@shared/types'
import type {
  WorkbenchRunOutputLine,
  WorkbenchTerminalSessionView,
} from '@/features/workbench/hooks/useWorkbenchCommandController'
import type { WorkbenchCommandHistoryItem } from '@/features/workbench/models/commands/workbenchCommandHistory'
import type { WorkbenchCommandSuggestion } from '@/features/workbench/models/commands/workbenchCommandSuggestions'
import type { WorkbenchRunConfiguration } from '@/features/workbench/models/commands/workbenchRunConfigurations'
import type {
  WorkbenchProjectContextFile,
  WorkbenchProjectContextIndex,
} from '@/features/workbench/models/project/workbenchProjectContextIndex'
import type { WorkbenchProject } from '@/features/workbench/models/project/workbenchProjects'
import type { WorkbenchOpenEditorTab } from '@/features/workbench/types/workbenchTypes'

/** Active project plus indexed files for prompts, completions, and context. */
export interface WorkbenchProjectBundle {
  project: WorkbenchProject
  projectContextIndex: WorkbenchProjectContextIndex
}

/** File tree selection and the loaded editor file metadata. */
export interface WorkbenchSelectionBundle {
  selectedEntry: Nullable<WorkbenchDirectoryEntry>
  selectedFilePath: Nullable<string>
  selectedFile: Nullable<WorkbenchReadFileResult>
}

/** Open tabs, buffer text, and dirty state shared across editor-side panels. */
export interface WorkbenchEditorDocumentBundle {
  editorContent: string
  openTabs: WorkbenchOpenEditorTab[]
  hasUnsavedChanges: boolean
}

/** Full editor pane state including loading, saving, and project index. */
export interface WorkbenchEditorSurfaceBundle extends WorkbenchEditorDocumentBundle {
  selectedFilePath: Nullable<string>
  selectedFile: Nullable<WorkbenchReadFileResult>
  canEditSelectedFile: boolean
  projectContextIndex: WorkbenchProjectContextIndex
  isLoadingFile: boolean
  isSavingFile: boolean
}

/** Command input, last run result, suggestions, and runner flags. */
export interface WorkbenchCommandBundle {
  commandInput: string
  commandResult: Nullable<WorkbenchRunCommandResult>
  commandSuggestions: WorkbenchCommandSuggestion[]
  runConfigurations: WorkbenchRunConfiguration[]
  isValidationStale: boolean
  isRunningCommand: boolean
}

/** Run output + history + configs + file list for run/terminal completions. */
export interface WorkbenchRunToolBundle {
  runOutputLines: WorkbenchRunOutputLine[]
  commandHistory: WorkbenchCommandHistoryItem[]
  runConfigurations: WorkbenchRunConfiguration[]
  projectFiles: WorkbenchProjectContextFile[]
}

export interface WorkbenchTerminalToolBundle {
  terminalSessions: WorkbenchTerminalSessionView[]
  activeTerminalSessionId: Nullable<string>
}

/** Short project identity for editor chrome (name + root). */
export interface WorkbenchEditorProjectBundle {
  name: string
  rootPath: string
}
