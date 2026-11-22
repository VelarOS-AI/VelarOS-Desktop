import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'

export interface ChatWorkspaceStageFileActions {
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenProjectPath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

export interface ChatWorkspaceStageActions extends ChatWorkspaceStageFileActions {
  selectedWorkerThreadId: Nullable<string>
  onOpenWorkerThread(threadId: string): void
}
