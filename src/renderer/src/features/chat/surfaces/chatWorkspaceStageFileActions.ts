import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'

export interface ChatWorkspaceStageActions {
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenProjectPath?: (path: string, focusLine?: number, mediaType?: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  selectedWorkerThreadId: Nullable<string>
  onOpenWorkerThread(threadId: string): void
}
