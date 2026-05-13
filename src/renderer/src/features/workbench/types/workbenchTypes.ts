import type { WorkbenchDirectoryEntry } from '@shared/types'
import type { WorkbenchReadFileResult } from '@shared/types'

export type TreeActionKind = 'create-file' | 'create-directory' | 'rename'

export interface PendingTreeAction {
  kind: TreeActionKind
  basePath: string
  entryPath?: string
  entryType?: WorkbenchDirectoryEntry['type']
}

export interface WorkbenchOpenEditorTab {
  path: string
  file: WorkbenchReadFileResult
  content: string
  externalChange?: WorkbenchOpenEditorExternalChange
}

export interface WorkbenchOpenEditorExternalChange {
  status: 'modified' | 'unavailable'
  detectedAt: number
  diskFile?: WorkbenchReadFileResult
  message?: string
}
